package repos

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"forge/internal/auth"
	"forge/internal/storage"
)

var slugRE = regexp.MustCompile(`^[a-z0-9][a-z0-9_.-]{0,99}$`)
var branchRE = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`)

type UserSummary struct { Username string `json:"username"`; DisplayName string `json:"display_name"` }
type Repository struct {
	ID string `json:"id"`
	Owner UserSummary `json:"owner"`
	Name string `json:"name"`
	Description string `json:"description"`
	Visibility string `json:"visibility"`
	DefaultBranch string `json:"default_branch"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	OwnerID string `json:"-"`
	DeletedAt *time.Time `json:"-"`
}
type Result struct { Repository Repository `json:"repository"`; Role string `json:"role"` }
type CreateRequest struct { Name string `json:"name"`; Description string `json:"description"`; DefaultBranch string `json:"default_branch"` }
type PatchRequest struct { Description *string `json:"description"`; DefaultBranch *string `json:"default_branch"` }

type Service struct { store *storage.Store }
func New(store *storage.Store) *Service { return &Service{store:store} }

func (s *Service) Create(user auth.PublicUser, req CreateRequest) (Repository,error) {
	name:=strings.ToLower(strings.TrimSpace(req.Name))
	branch:=req.DefaultBranch
	if branch=="" { branch="main" }
	if !slugRE.MatchString(name) || name=="." || name==".." || strings.Contains(name,"..") || strings.HasSuffix(name,".") || len(req.Description)>500 || !validBranch(branch) { return Repository{},errors.New("invalid_input") }
	ids,err:=s.store.Subdirs("repos"); if err!=nil{return Repository{},err}
	for _,id:=range ids { var old Repository; if err:=s.store.Read([]string{"repos",id,"repository.json"},&old); err==nil && old.OwnerID==user.ID && old.Name==name && old.DeletedAt==nil { return Repository{},errors.New("conflict") } }
	raw:=make([]byte,16); if _,err:=rand.Read(raw);err!=nil{return Repository{},err}
	now:=time.Now().UTC()
	r:=Repository{ID:hex.EncodeToString(raw),Owner:UserSummary{user.Username,user.DisplayName},Name:name,Description:strings.TrimSpace(req.Description),Visibility:"private",DefaultBranch:branch,CreatedAt:now,UpdatedAt:now,OwnerID:user.ID}
	if err:=s.store.Write([]string{"repos",r.ID,"repository.json"},r);err!=nil{return Repository{},err}
	return r,nil
}

func validBranch(branch string) bool {
	if !branchRE.MatchString(branch) || strings.Contains(branch,"..") || strings.HasSuffix(branch,"/") || strings.HasSuffix(branch,".") || strings.HasSuffix(branch,".lock") { return false }
	for _,part:=range strings.Split(branch,"/") { if part==""||part=="."||part==".." { return false } }
	return true
}

func (s *Service) List(ownerID string) ([]Repository,error) {
	ids,err:=s.store.Subdirs("repos"); if err!=nil{return nil,err}
	out:=make([]Repository,0,len(ids))
	for _,id:=range ids { var r Repository; if e:=s.store.Read([]string{"repos",id,"repository.json"},&r);e!=nil{return nil,e}; if r.OwnerID==ownerID&&r.DeletedAt==nil { out=append(out,r) } }
	return out,nil
}

func (s *Service) Get(owner, name, ownerID string) (Repository,error) {
	if owner==""||name=="" { return Repository{},storage.ErrNotFound }
	ids,err:=s.store.Subdirs("repos");if err!=nil{return Repository{},err}
	for _,id:=range ids { var r Repository; if e:=s.store.Read([]string{"repos",id,"repository.json"},&r);e!=nil{return Repository{},e}; if r.Owner.Username==owner&&r.Name==name&&r.OwnerID==ownerID&&r.DeletedAt==nil{return r,nil} }
	return Repository{},storage.ErrNotFound
}

func (s *Service) CanReadRepository(userID, fullName string) bool {
	parts:=strings.Split(fullName,"/");if len(parts)!=2{return false}
	_,err:=s.Get(parts[0],parts[1],userID);return err==nil
}

func (s *Service) Patch(r Repository, req PatchRequest) (Repository,error) {
	if req.Description==nil&&req.DefaultBranch==nil{return Repository{},errors.New("invalid_input")}
	if req.Description!=nil { if len(*req.Description)>500{return Repository{},errors.New("invalid_input")}; r.Description=strings.TrimSpace(*req.Description) }
	if req.DefaultBranch!=nil { if !validBranch(*req.DefaultBranch){return Repository{},errors.New("invalid_input")};r.DefaultBranch=*req.DefaultBranch }
	r.UpdatedAt=time.Now().UTC()
	if err:=s.store.Write([]string{"repos",r.ID,"repository.json"},r);err!=nil{return Repository{},fmt.Errorf("save repository: %w",err)}
	return r,nil
}

func (s *Service) Delete(r Repository, confirmation string) error {
	if confirmation!=r.Owner.Username+"/"+r.Name{return errors.New("invalid_input")}
	now:=time.Now().UTC();r.DeletedAt=&now;r.UpdatedAt=now
	return s.store.Write([]string{"repos",r.ID,"repository.json"},r)
}
