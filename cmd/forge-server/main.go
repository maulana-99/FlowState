package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"forge/internal/auth"
	"forge/internal/repos"
	"forge/internal/storage"
)

const maxJSONBody = 16 << 20
type contextKey int
const userContext contextKey = iota

type app struct {
	auth *auth.Service
	repos *repos.Service
	origin string
	secureCookie bool
	cookieName string
	webDir string
	loginLimit loginLimiter
}

type loginLimiter struct { mu sync.Mutex; hits map[string][]time.Time }
func (l *loginLimiter) allow(key string) bool {
	l.mu.Lock(); defer l.mu.Unlock()
	now:=time.Now(); if l.hits==nil { l.hits=map[string][]time.Time{} }
	if len(l.hits)>4096 { for k, times:=range l.hits { if len(times)==0||now.Sub(times[len(times)-1])>time.Minute { delete(l.hits,k) } } }
	times:=l.hits[key]; fresh:=times[:0]
	for _,t:=range times { if now.Sub(t)<time.Minute { fresh=append(fresh,t) } }
	if len(fresh)>=10 { l.hits[key]=fresh; return false }
	l.hits[key]=append(fresh,now); return true
}

func main() {
	addr:=flagValue("addr","127.0.0.1:8080")
	dataDir:=flagValue("data-dir","")
	webDir:=flagValue("web-dir","./web")
	origin:=flagValue("origin","")
	if dataDir=="" { log.Fatal("--data-dir is required and must be outside the source checkout") }
	checkout,err:=os.Getwd(); if err!=nil { log.Fatal("cannot determine checkout root") }
	store,err:=storage.Open(dataDir,checkout); if err!=nil { log.Fatalf("open data directory: %v",err) }
	defer store.Close()
	if origin=="" { origin=defaultOrigin(addr) }
	parsed,err:=url.Parse(origin)
	if err!=nil || parsed.Scheme=="" || parsed.Host=="" || parsed.Path!="" || parsed.RawQuery!="" || parsed.Fragment!="" { log.Fatal("--origin must be an origin with scheme and host only") }
	secure:=parsed.Scheme=="https"
	if !secure && !isLoopbackAddr(addr) { log.Fatal("non-loopback binding requires an HTTPS --origin behind a TLS reverse proxy") }
	webAbs,err:=filepath.Abs(webDir); if err!=nil { log.Fatal("invalid --web-dir") }
	a:=&app{auth:auth.New(store),repos:repos.New(store),origin:strings.TrimRight(origin,"/"),secureCookie:secure,webDir:webAbs}
	if secure { a.cookieName="__Host-forge_session" } else { a.cookieName="forge_session" }
	server:=&http.Server{Addr:addr,Handler:a.handler(),ReadHeaderTimeout:5*time.Second,ReadTimeout:30*time.Second,WriteTimeout:2*time.Minute,IdleTimeout:60*time.Second,MaxHeaderBytes:1<<20}
	log.Printf("Forge listening on %s",addr)
	if err:=server.ListenAndServe();err!=nil&&!errors.Is(err,http.ErrServerClosed){log.Fatalf("server failed: %v",err)}
}

// Kept local to avoid package-level flag state in an embeddable server.
func flagValue(name, def string) string {
	for i:=1;i<len(os.Args);i++ { arg:=os.Args[i]; if arg=="--"+name&&i+1<len(os.Args){return os.Args[i+1]}; if strings.HasPrefix(arg,"--"+name+"="){return strings.TrimPrefix(arg,"--"+name+"=")} }
	return def
}

func isLoopbackAddr(addr string) bool {
	host,_,err:=net.SplitHostPort(addr); if err!=nil{return false}
	if strings.EqualFold(host,"localhost"){return true}
	ip:=net.ParseIP(host);return ip!=nil&&ip.IsLoopback()
}
func defaultOrigin(addr string) string { host,_,err:=net.SplitHostPort(addr); if err!=nil||!isLoopbackAddr(addr){return ""}; if host=="localhost"{return "http://localhost:"+port(addr)}; return "http://"+addr }
func port(addr string) string { _,p,_:=net.SplitHostPort(addr); return p }

func (a *app) handler() http.Handler {
	m:=http.NewServeMux()
	m.HandleFunc("POST /api/v1/setup",a.setup)
	m.HandleFunc("POST /api/v1/session",a.login)
	m.HandleFunc("DELETE /api/v1/session",a.logout)
	m.HandleFunc("GET /api/v1/me",a.me)
	m.HandleFunc("GET /api/v1/tokens",a.listTokens)
	m.HandleFunc("POST /api/v1/tokens",a.createToken)
	m.HandleFunc("DELETE /api/v1/tokens/{token_id}",a.revokeToken)
	m.HandleFunc("POST /api/v1/repos",a.createRepo)
	m.HandleFunc("GET /api/v1/repos",a.listRepos)
	m.HandleFunc("GET /api/v1/repos/{owner}/{name}",a.getRepo)
	m.HandleFunc("PATCH /api/v1/repos/{owner}/{name}",a.patchRepo)
	m.HandleFunc("DELETE /api/v1/repos/{owner}/{name}",a.deleteRepo)
	m.Handle("/",http.FileServer(http.Dir(a.webDir)))
	return http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
		w.Header().Set("X-Content-Type-Options","nosniff")
		w.Header().Set("Referrer-Policy","same-origin")
		w.Header().Set("X-Frame-Options","DENY")
		if strings.HasPrefix(r.URL.Path,"/api/") { w.Header().Set("Cache-Control","no-store") }
		m.ServeHTTP(w,r)
	})
}

func (a *app) setup(w http.ResponseWriter,r *http.Request) {
	if !a.sameOrigin(r) { writeError(w,403,"forbidden","request origin is not allowed");return }
	var in struct { Username string `json:"username"`; DisplayName string `json:"display_name"`; Password string `json:"password"` }
	if !decodeJSON(w,r,&in){return}
	u,err:=a.auth.Setup(in.Username,in.DisplayName,in.Password)
	switch { case err==nil: writeJSON(w,201,map[string]any{"user":u}); case err.Error()=="setup_closed":writeError(w,409,"conflict","initial setup is already complete");case err.Error()=="invalid_input":writeError(w,400,"invalid_request","invalid setup details");default:writeError(w,500,"internal_error","request could not be completed") }
}

func (a *app) login(w http.ResponseWriter,r *http.Request) {
	if !a.sameOrigin(r) { writeError(w,403,"forbidden","request origin is not allowed");return }
	if !a.loginLimit.allow(remoteIP(r.RemoteAddr)) { writeError(w,429,"rate_limited","too many login attempts");return }
	var in struct { Username string `json:"username"`; Password string `json:"password"` }
	if !decodeJSON(w,r,&in){return}
	u,session,csrf,expires,err:=a.auth.Login(in.Username,in.Password)
	if err!=nil { if err.Error()=="unauthorized" { writeError(w,401,"unauthorized","invalid username or password") } else { writeError(w,500,"internal_error","request could not be completed") }; return }
	http.SetCookie(w,&http.Cookie{Name:a.cookieName,Value:session,Path:"/",HttpOnly:true,Secure:a.secureCookie,SameSite:http.SameSiteLaxMode,Expires:expires,MaxAge:int(time.Until(expires).Seconds())})
	writeJSON(w,200,map[string]any{"user":u,"csrf_token":csrf,"expires_at":expires})
}

func remoteIP(addr string) string { host,_,err:=net.SplitHostPort(addr); if err!=nil{return "unknown"};return host }

func (a *app) logout(w http.ResponseWriter,r *http.Request) {
	_,_,ok:=a.session(w,r,true,false);if !ok{return}
	c,err:=r.Cookie(a.cookieName); if err==nil { if e:=a.auth.Logout(c.Value);e!=nil{writeError(w,500,"internal_error","request could not be completed");return} }
	http.SetCookie(w,&http.Cookie{Name:a.cookieName,Value:"",Path:"/",HttpOnly:true,Secure:a.secureCookie,SameSite:http.SameSiteLaxMode,MaxAge:-1})
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) me(w http.ResponseWriter,r *http.Request) { id,_,ok:=a.session(w,r,false,false);if !ok{return};writeJSON(w,200,map[string]any{"user":id.User}) }
func (a *app) listTokens(w http.ResponseWriter,r *http.Request) { id,_,ok:=a.session(w,r,false,false);if !ok{return};items,err:=a.auth.ListTokens(id.User.ID);if err!=nil{writeError(w,500,"internal_error","request could not be completed");return};writeJSON(w,200,map[string]any{"items":items}) }
func (a *app) createToken(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,true,false);if !ok{return}
	var in struct { Name string `json:"name"`; Scopes []auth.Scope `json:"scopes"`; Repositories []string `json:"repositories"`; ExpiresInDays int `json:"expires_in_days"` }
	if !decodeJSON(w,r,&in){return}
	meta,value,err:=a.auth.CreateToken(id.User.ID,in.Name,in.Scopes,in.Repositories,in.ExpiresInDays,func(repo string)bool{return a.repos.CanReadRepository(id.User.ID,repo)})
	if err!=nil { if err.Error()=="invalid_input"{writeError(w,400,"invalid_request","invalid token settings")}else{writeError(w,500,"internal_error","request could not be completed")};return }
	writeJSON(w,201,map[string]any{"token":meta,"token_value":value})
}
func (a *app) revokeToken(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,true,false);if !ok{return}
	err:=a.auth.RevokeToken(id.User.ID,r.PathValue("token_id"));if err!=nil{writeError(w,404,"not_found","resource not found");return};w.WriteHeader(http.StatusNoContent)
}

func (a *app) createRepo(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,true,false);if !ok{return}
	var in repos.CreateRequest;if !decodeJSON(w,r,&in){return}
	repo,err:=a.repos.Create(id.User,in)
	switch {case err==nil:writeJSON(w,201,map[string]any{"repository":repo});case err.Error()=="invalid_input":writeError(w,400,"invalid_request","invalid repository details");case err.Error()=="conflict":writeError(w,409,"conflict","repository already exists");default:writeError(w,500,"internal_error","request could not be completed")}
}
func (a *app) listRepos(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,false,false);if !ok{return}
	items,err:=a.repos.List(id.User.ID);if err!=nil{writeError(w,500,"internal_error","request could not be completed");return}
	limit:=50;if raw:=r.URL.Query().Get("limit");raw!=""{n,e:=strconv.Atoi(raw);if e!=nil||n<1||n>100{writeError(w,400,"invalid_request","invalid pagination");return};limit=n}
	start:=0;if cursor:=r.URL.Query().Get("cursor");cursor!=""{found:=false;for i,item:=range items{if item.ID==cursor{start=i+1;found=true;break}};if !found{writeError(w,400,"invalid_request","invalid pagination");return}}
	end:=start+limit;if end>len(items){end=len(items)}
	page:=items[start:end];var next *string;if end<len(items){v:=page[len(page)-1].ID;next=&v}
	writeJSON(w,200,map[string]any{"items":page,"next_cursor":next})
}
func (a *app) getRepo(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,false,true);if !ok{return}
	repo,err:=a.repos.Get(r.PathValue("owner"),r.PathValue("name"),id.User.ID);if err!=nil{writeError(w,404,"not_found","resource not found");return}
	writeJSON(w,200,repos.Result{Repository:repo,Role:"admin"})
}
func (a *app) patchRepo(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,true,true);if !ok{return}
	repo,err:=a.repos.Get(r.PathValue("owner"),r.PathValue("name"),id.User.ID);if err!=nil{writeError(w,404,"not_found","resource not found");return}
	var in repos.PatchRequest;if !decodeJSON(w,r,&in){return}
	updated,err:=a.repos.Patch(repo,in);if err!=nil{if err.Error()=="invalid_input"{writeError(w,400,"invalid_request","invalid repository settings")}else{writeError(w,500,"internal_error","request could not be completed")};return}
	writeJSON(w,200,map[string]any{"repository":updated})
}
func (a *app) deleteRepo(w http.ResponseWriter,r *http.Request) {
	id,_,ok:=a.session(w,r,true,true);if !ok{return}
	repo,err:=a.repos.Get(r.PathValue("owner"),r.PathValue("name"),id.User.ID);if err!=nil{writeError(w,404,"not_found","resource not found");return}
	var in struct{ Confirmation string `json:"confirmation"` };if !decodeJSON(w,r,&in){return}
	if err:=a.repos.Delete(repo,in.Confirmation);err!=nil{if err.Error()=="invalid_input"{writeError(w,400,"invalid_request","repository confirmation does not match")}else{writeError(w,500,"internal_error","request could not be completed")};return};w.WriteHeader(http.StatusNoContent)
}

func (a *app) session(w http.ResponseWriter,r *http.Request,mutating,hidePrivate bool)(auth.Identity,*auth.Session,bool){
	cookie,_:=r.Cookie(a.cookieName); bearer:=strings.TrimPrefix(r.Header.Get("Authorization"),"Bearer ")
	if bearer==r.Header.Get("Authorization"){bearer=""}
	var cv string;if cookie!=nil{cv=cookie.Value}
	id,sess,err:=a.auth.Authenticate(cv,bearer)
	if err!=nil||!id.Session { if hidePrivate{writeError(w,404,"not_found","resource not found")}else{writeError(w,401,"unauthorized","authentication required")};return auth.Identity{},nil,false }
	if mutating {
		if !a.sameOrigin(r){writeError(w,403,"forbidden","request origin is not allowed");return auth.Identity{},nil,false}
		if !a.auth.CheckCSRF(sess,r.Header.Get("X-CSRF-Token")){writeError(w,403,"forbidden","CSRF validation failed");return auth.Identity{},nil,false}
	}
	r=r.WithContext(context.WithValue(r.Context(),userContext,id))
	return id,sess,true
}

func (a *app) sameOrigin(r *http.Request) bool {
	return r.Header.Get("Origin")==a.origin
}

func decodeJSON(w http.ResponseWriter,r *http.Request,dst any)bool{
	r.Body=http.MaxBytesReader(w,r.Body,maxJSONBody)
	dec:=json.NewDecoder(r.Body);dec.DisallowUnknownFields()
	if err:=dec.Decode(dst);err!=nil{writeError(w,400,"invalid_request","malformed JSON request");return false}
	if err:=dec.Decode(&struct{}{});err!=io.EOF{writeError(w,400,"invalid_request","request must contain one JSON value");return false}
	return true
}
func writeJSON(w http.ResponseWriter,status int,value any){w.Header().Set("Content-Type","application/json; charset=utf-8");w.WriteHeader(status);_ = json.NewEncoder(w).Encode(value)}
func writeError(w http.ResponseWriter,status int,code,message string){writeJSON(w,status,map[string]any{"error":map[string]string{"code":code,"message":message}})}

var _ = http.ErrServerClosed
var _ = filepath.Separator
