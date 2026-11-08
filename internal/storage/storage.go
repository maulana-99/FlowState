package storage

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

var ErrNotFound = errors.New("not found")

type Store struct {
	root string
	mu   sync.RWMutex
	lock *os.File
}

// Open requires a data directory outside the application checkout. The caller
// supplies the checkout root so a typo cannot place secrets beside source.
func Open(root, checkout string) (*Store, error) {
	if strings.TrimSpace(root) == "" {
		return nil, errors.New("data directory is required")
	}
	absRoot, err := filepath.Abs(root)
	if err != nil { return nil, err }
	absCheckout, err := filepath.Abs(checkout)
	if err != nil { return nil, err }
	rel, err := filepath.Rel(absCheckout, absRoot)
	if err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return nil, errors.New("data directory must be outside the checkout")
	}
	if err := os.MkdirAll(absRoot, 0700); err != nil { return nil, err }
	info, err := os.Lstat(absRoot)
	if err != nil { return nil, err }
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() { return nil, errors.New("data directory must be a real directory") }
	for _, d := range []string{"users", "repos", "sessions", "tokens", "locks"} {
		if err := os.MkdirAll(filepath.Join(absRoot, d), 0700); err != nil { return nil, err }
		if err := rejectSymlink(filepath.Join(absRoot, d)); err != nil { return nil, err }
	}
	lock, err := os.OpenFile(filepath.Join(absRoot, ".forge-process.lock"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil { return nil, errors.New("data directory is locked by another Forge server; inspect and remove a stale .forge-process.lock only after confirming no server is running") }
	if _, err := lock.WriteString(strconv.Itoa(os.Getpid())); err != nil { _ = lock.Close(); _ = os.Remove(lock.Name()); return nil, err }
	if err := lock.Sync(); err != nil { _ = lock.Close(); _ = os.Remove(lock.Name()); return nil, err }
	return &Store{root: absRoot, lock: lock}, nil
}

func (s *Store) Root() string { return s.root }

func (s *Store) Close() error {
	if s.lock == nil { return nil }
	name := s.lock.Name()
	if err := s.lock.Close(); err != nil { return err }
	s.lock = nil
	return os.Remove(name)
}

func rejectSymlink(path string) error {
	info, err := os.Lstat(path)
	if err != nil { return err }
	if info.Mode()&os.ModeSymlink != 0 { return errors.New("symlink in data directory") }
	return nil
}

func (s *Store) path(parts ...string) (string, error) {
	for _, p := range parts {
		if p == "" || p == "." || p == ".." || strings.ContainsAny(p, `/\`) { return "", errors.New("invalid storage key") }
	}
	p := filepath.Join(append([]string{s.root}, parts...)...)
	rel, err := filepath.Rel(s.root, p)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) { return "", errors.New("storage path escaped root") }
	return p, nil
}

func (s *Store) Read(parts []string, dst any) error {
	s.mu.RLock(); defer s.mu.RUnlock()
	p, err := s.path(parts...); if err != nil { return err }
	if err = rejectAncestors(s.root, p); err != nil { return err }
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) { return ErrNotFound }
	if err != nil { return err }
	if err = json.Unmarshal(b, dst); err != nil { return fmt.Errorf("invalid stored record: %w", err) }
	return nil
}

func (s *Store) Write(parts []string, value any) error {
	s.mu.Lock(); defer s.mu.Unlock()
	p, err := s.path(parts...); if err != nil { return err }
	dir := filepath.Dir(p)
	if err = os.MkdirAll(dir, 0700); err != nil { return err }
	if err = rejectAncestors(s.root, p); err != nil { return err }
	b, err := json.Marshal(value); if err != nil { return err }
	var nonce [8]byte
	if _, err = rand.Read(nonce[:]); err != nil { return err }
	tmp := filepath.Join(dir, ".tmp-"+hex.EncodeToString(nonce[:]))
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600); if err != nil { return err }
	ok := false
	defer func() { f.Close(); if !ok { _ = os.Remove(tmp) } }()
	if _, err = f.Write(b); err != nil { return err }
	if err = f.Sync(); err != nil { return err }
	if err = f.Close(); err != nil { return err }
	if err = os.Rename(tmp, p); err != nil { return err }
	ok = true
	return nil
}

func (s *Store) Delete(parts []string) error {
	s.mu.Lock(); defer s.mu.Unlock()
	p, err := s.path(parts...); if err != nil { return err }
	if err = rejectAncestors(s.root, p); err != nil { return err }
	err = os.Remove(p)
	if errors.Is(err, fs.ErrNotExist) { return ErrNotFound }
	return err
}

func (s *Store) List(dir string) ([]string, error) {
	s.mu.RLock(); defer s.mu.RUnlock()
	p, err := s.path(dir); if err != nil { return nil, err }
	if err = rejectAncestors(s.root, p); err != nil { return nil, err }
	entries, err := os.ReadDir(p)
	if errors.Is(err, fs.ErrNotExist) { return []string{}, nil }
	if err != nil { return nil, err }
	result := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.Type()&os.ModeSymlink != 0 { return nil, errors.New("symlink in data directory") }
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") { result = append(result, strings.TrimSuffix(e.Name(), ".json")) }
	}
	return result, nil
}

func (s *Store) Subdirs(dir string) ([]string, error) {
	s.mu.RLock(); defer s.mu.RUnlock()
	p, err := s.path(dir); if err != nil { return nil, err }
	if err = rejectAncestors(s.root, p); err != nil { return nil, err }
	entries, err := os.ReadDir(p)
	if errors.Is(err, fs.ErrNotExist) { return []string{}, nil }
	if err != nil { return nil, err }
	result := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.Type()&os.ModeSymlink != 0 { return nil, errors.New("symlink in data directory") }
		if e.IsDir() { result = append(result, e.Name()) }
	}
	return result, nil
}

func rejectAncestors(root, target string) error {
	rel, err := filepath.Rel(root, target); if err != nil { return err }
	cur := root
	if err := rejectSymlink(cur); err != nil { return err }
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "." || part == "" { continue }
		cur = filepath.Join(cur, part)
		info, e := os.Lstat(cur)
		if errors.Is(e, fs.ErrNotExist) { continue }
		if e != nil { return e }
		if info.Mode()&os.ModeSymlink != 0 { return errors.New("symlink in data directory") }
	}
	return nil
}
