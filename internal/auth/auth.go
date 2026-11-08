package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strings"
	"sync"
	"time"

	"forge/internal/storage"
)

const passwordIterations = 310000
const sessionLifetime = 12 * time.Hour

type User struct {
	ID          string    `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	CreatedAt   time.Time `json:"created_at"`
	Salt        string    `json:"password_salt"`
	Password    string    `json:"password_hash"`
	Iterations  int       `json:"password_iterations"`
}

type PublicUser struct {
	ID          string    `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	CreatedAt   time.Time `json:"created_at"`
}

func (u User) Public() PublicUser { return PublicUser{u.ID, u.Username, u.DisplayName, u.CreatedAt} }

type Session struct {
	UserID     string    `json:"user_id"`
	CSRFHash   string    `json:"csrf_token_hash"`
	CreatedAt  time.Time `json:"created_at"`
	ExpiresAt  time.Time `json:"expires_at"`
}

type Scope string

const (
	ScopeRead  Scope = "repo:read"
	ScopeWrite Scope = "repo:write"
)

type Token struct {
	TokenID     string    `json:"token_id"`
	TokenHash   string    `json:"token_hash"`
	UserID      string    `json:"user_id"`
	Name        string    `json:"name"`
	Scopes      []Scope   `json:"scopes"`
	Repositories []string `json:"repositories"`
	CreatedAt   time.Time `json:"created_at"`
	ExpiresAt   time.Time `json:"expires_at"`
	RevokedAt   *time.Time `json:"revoked_at"`
}

type TokenMetadata struct {
	TokenID     string    `json:"token_id"`
	Name        string    `json:"name"`
	Scopes      []Scope   `json:"scopes"`
	Repositories []string `json:"repositories"`
	CreatedAt   time.Time `json:"created_at"`
	ExpiresAt   time.Time `json:"expires_at"`
	RevokedAt   *time.Time `json:"revoked_at"`
}

func (t Token) Public() TokenMetadata { return TokenMetadata{t.TokenID, t.Name, t.Scopes, t.Repositories, t.CreatedAt, t.ExpiresAt, t.RevokedAt} }

type Identity struct {
	User  PublicUser
	Token *Token
	Session bool
}

type Service struct {
	store *storage.Store
	mu sync.Mutex
}

func New(store *storage.Store) *Service { return &Service{store: store} }

func randomBytes(n int) ([]byte, error) { b := make([]byte, n); _, err := rand.Read(b); return b, err }
func sessionKey(token string) string { sum := sha256.Sum256([]byte(token)); return hex.EncodeToString(sum[:]) }
func tokenSecretHash(token string) string { sum := sha256.Sum256([]byte(token)); return hex.EncodeToString(sum[:]) }

func (s *Service) Setup(username, displayName, password string) (PublicUser, error) {
	s.mu.Lock(); defer s.mu.Unlock()
	users, err := s.store.List("users"); if err != nil { return PublicUser{}, err }
	if len(users) != 0 { return PublicUser{}, errors.New("setup_closed") }
	username = strings.ToLower(strings.TrimSpace(username))
	if !validUsername(username) || strings.TrimSpace(displayName) == "" || len(displayName) > 100 || len(password) < 12 || len(password) > 1024 { return PublicUser{}, errors.New("invalid_input") }
	id, err := randomBytes(16); if err != nil { return PublicUser{}, err }
	salt, err := randomBytes(16); if err != nil { return PublicUser{}, err }
	now := time.Now().UTC()
	u := User{ID: hex.EncodeToString(id), Username: username, DisplayName: strings.TrimSpace(displayName), CreatedAt: now, Salt: base64.RawStdEncoding.EncodeToString(salt), Password: hex.EncodeToString(pbkdf2([]byte(password), salt, passwordIterations, 32)), Iterations: passwordIterations}
	if err := s.store.Write([]string{"users", u.ID+".json"}, u); err != nil { return PublicUser{}, err }
	return u.Public(), nil
}

func validUsername(s string) bool {
	if len(s) < 3 || len(s) > 32 || s[0] < 'a' || s[0] > 'z' { return false }
	for _, c := range s { if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') { return false } }
	return s[len(s)-1] != '-'
}

func (s *Service) Owner() (User, error) {
	ids, err := s.store.List("users"); if err != nil { return User{}, err }
	if len(ids) == 0 { return User{}, storage.ErrNotFound }
	var u User
	if err = s.store.Read([]string{"users", ids[0]+".json"}, &u); err != nil { return User{}, err }
	return u, nil
}

func (s *Service) Login(username, password string) (PublicUser, string, string, time.Time, error) {
	u, err := s.Owner(); if err != nil { return PublicUser{}, "", "", time.Time{}, errors.New("unauthorized") }
	if u.Username != strings.ToLower(strings.TrimSpace(username)) || len(password) > 1024 || u.Iterations != passwordIterations { return PublicUser{}, "", "", time.Time{}, errors.New("unauthorized") }
	salt, e := base64.RawStdEncoding.DecodeString(u.Salt); if e != nil { return PublicUser{}, "", "", time.Time{}, errors.New("invalid stored password") }
	got := pbkdf2([]byte(password), salt, u.Iterations, 32)
	want, e := hex.DecodeString(u.Password); if e != nil || !hmac.Equal(got, want) { return PublicUser{}, "", "", time.Time{}, errors.New("unauthorized") }
	raw, err := randomBytes(32); if err != nil { return PublicUser{}, "", "", time.Time{}, err }
	csrf, err := randomBytes(32); if err != nil { return PublicUser{}, "", "", time.Time{}, err }
	token := base64.RawURLEncoding.EncodeToString(raw)
	now := time.Now().UTC(); exp := now.Add(sessionLifetime)
	csrfValue := base64.RawURLEncoding.EncodeToString(csrf)
	sess := Session{UserID:u.ID, CSRFHash:sessionKey(csrfValue), CreatedAt:now, ExpiresAt:exp}
	if err := s.store.Write([]string{"sessions", sessionKey(token)+".json"}, sess); err != nil { return PublicUser{}, "", "", time.Time{}, err }
	return u.Public(), token, csrfValue, exp, nil
}

func (s *Service) Authenticate(cookie, bearer string) (Identity, *Session, error) {
	if bearer != "" && cookie != "" { return Identity{}, nil, errors.New("ambiguous credentials") }
	if bearer != "" {
		parts := strings.Split(bearer, "_")
		if len(parts) != 5 || parts[0] != "forge" || parts[1] != "pat" || parts[2] != "v1" || len(parts[3]) != 32 || len(parts[4]) != 64 { return Identity{}, nil, errors.New("unauthorized") }
		if _, err := hex.DecodeString(parts[3]+parts[4]); err != nil { return Identity{}, nil, errors.New("unauthorized") }
		var t Token
		if err := s.store.Read([]string{"tokens", parts[3]+".json"}, &t); err != nil { return Identity{}, nil, errors.New("unauthorized") }
		if t.RevokedAt != nil || time.Now().UTC().After(t.ExpiresAt) || !hmac.Equal([]byte(t.TokenHash), []byte(tokenSecretHash(bearer))) { return Identity{}, nil, errors.New("unauthorized") }
		u, err := s.userByID(t.UserID); if err != nil { return Identity{}, nil, errors.New("unauthorized") }
		return Identity{User:u.Public(), Token:&t}, nil, nil
	}
	if cookie == "" { return Identity{}, nil, errors.New("unauthorized") }
	var sess Session
	if err := s.store.Read([]string{"sessions", sessionKey(cookie)+".json"}, &sess); err != nil || time.Now().UTC().After(sess.ExpiresAt) { return Identity{}, nil, errors.New("unauthorized") }
	u, err := s.userByID(sess.UserID); if err != nil { return Identity{}, nil, errors.New("unauthorized") }
	return Identity{User:u.Public(), Session:true}, &sess, nil
}

func (s *Service) CheckCSRF(sess *Session, value string) bool { return sess != nil && value != "" && hmac.Equal([]byte(sess.CSRFHash), []byte(sessionKey(value))) }

func (s *Service) Logout(cookie string) error {
	if cookie == "" { return nil }
	err := s.store.Delete([]string{"sessions", sessionKey(cookie)+".json"})
	if errors.Is(err, storage.ErrNotFound) { return nil }; return err
}

func (s *Service) CreateToken(userID, name string, scopes []Scope, repositories []string, days int, canReadRepository func(string) bool) (TokenMetadata, string, error) {
	if len(name) < 1 || len(name) > 64 || strings.TrimSpace(name) != name || days < 1 || days > 90 || len(scopes) == 0 || len(repositories) == 0 { return TokenMetadata{}, "", errors.New("invalid_input") }
	seenScope := map[Scope]bool{}
	for _, scope := range scopes { if scope != ScopeRead && scope != ScopeWrite || seenScope[scope] { return TokenMetadata{}, "", errors.New("invalid_input") }; seenScope[scope] = true }
	seenRepo := map[string]bool{}
	for _, repo := range repositories { if !validRepoAllowlist(repo) || seenRepo[repo] || !canReadRepository(repo) { return TokenMetadata{}, "", errors.New("invalid_input") }; seenRepo[repo] = true }
	if seenScope[ScopeWrite] && !seenScope[ScopeRead] { scopes = append(scopes, ScopeRead) }
	// Canonical sorted order stabilizes metadata and authorization checks.
	if len(scopes) == 2 { scopes = []Scope{ScopeRead, ScopeWrite} }
	if len(repositories) > 1 { sortStrings(repositories) }
	idb, err := randomBytes(16); if err != nil { return TokenMetadata{}, "", err }
	secret, err := randomBytes(32); if err != nil { return TokenMetadata{}, "", err }
	id := hex.EncodeToString(idb)
	value := "forge_pat_v1_"+id+"_"+hex.EncodeToString(secret)
	now := time.Now().UTC()
	t := Token{TokenID:id, TokenHash:tokenSecretHash(value), UserID:userID, Name:name, Scopes:scopes, Repositories:repositories, CreatedAt:now, ExpiresAt:now.Add(time.Duration(days)*24*time.Hour)}
	if err := s.store.Write([]string{"tokens", id+".json"}, t); err != nil { return TokenMetadata{}, "", err }
	return t.Public(), value, nil
}

func validRepoAllowlist(s string) bool { p := strings.Split(s, "/"); return len(p) == 2 && validUsername(p[0]) && validName(p[1]) }
func validName(s string) bool { if len(s) < 1 || len(s) > 100 { return false }; for _, c := range s { if !(c >= 'a'&&c<='z'||c>='0'&&c<='9'||c=='-'||c=='_'||c=='.') { return false } }; return s != "." && s != ".." && !strings.HasSuffix(s, ".") }
func sortStrings(a []string) { for i:=1;i<len(a);i++ { for j:=i;j>0&&a[j]<a[j-1];j-- { a[j],a[j-1]=a[j-1],a[j] } } }

func (s *Service) ListTokens(userID string) ([]TokenMetadata, error) {
	ids, err := s.store.List("tokens"); if err != nil { return nil, err }
	out := make([]TokenMetadata,0,len(ids))
	for _, id := range ids { var t Token; if err := s.store.Read([]string{"tokens", id+".json"}, &t); err != nil { return nil, err }; if t.UserID == userID { out = append(out,t.Public()) } }
	return out,nil
}

func (s *Service) RevokeToken(userID, id string) error {
	if len(id)!=32 { return errors.New("not_found") }
	var t Token
	if err:=s.store.Read([]string{"tokens", id+".json"}, &t); err!=nil || t.UserID!=userID { return errors.New("not_found") }
	now:=time.Now().UTC(); t.RevokedAt=&now
	return s.store.Write([]string{"tokens", id+".json"}, t)
}

func (s *Service) userByID(id string) (User,error) { var u User; err:=s.store.Read([]string{"users",id+".json"},&u); return u,err }

// RFC 8018 PBKDF2-HMAC-SHA256.
func pbkdf2(password, salt []byte, iterations, length int) []byte {
	var out []byte
	for block:=uint32(1);len(out)<length;block++ {
		mac:=hmac.New(sha256.New,password); _,_=mac.Write(salt); _,_=mac.Write([]byte{byte(block>>24),byte(block>>16),byte(block>>8),byte(block)})
		u:=mac.Sum(nil); t:=append([]byte(nil),u...)
		for i:=1;i<iterations;i++ { mac=hmac.New(sha256.New,password); _,_=mac.Write(u); u=mac.Sum(nil); for j:=range t { t[j]^=u[j] } }
		out=append(out,t...)
	}
	return out[:length]
}

