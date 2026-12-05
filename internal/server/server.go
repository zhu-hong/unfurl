// Package server owns the HTTP server lifecycle: listening, graceful shutdown
// and binding the routes registered by the api package.
package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"time"
)

// Server wraps an http.Server so the composition root can start it before the
// UI and stop it on shutdown. It does not build routes or handlers.
type Server struct {
	httpServer *http.Server
	listener   net.Listener
}

// New creates a server that will serve handler on addr once Start is called.
func New(addr string, handler http.Handler) *Server {
	return &Server{
		httpServer: &http.Server{
			Addr:              addr,
			Handler:           handler,
			ReadHeaderTimeout: 10 * time.Second,
		},
	}
}

// Start binds addr and serves in the background. Listening happens
// synchronously so a busy port surfaces as an error here instead of inside a
// goroutine that can only log it.
func (s *Server) Start() error {
	listener, err := net.Listen("tcp", s.httpServer.Addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", s.httpServer.Addr, err)
	}
	s.listener = listener

	go func() {
		if err := s.httpServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("http server stopped unexpectedly", "addr", listener.Addr().String(), "err", err)
		}
	}()
	return nil
}

// Addr returns the address the server is bound to. Before Start it is the
// configured address; afterwards it is the resolved one, which is how tests
// learn the port when they listen on :0.
func (s *Server) Addr() string {
	if s.listener == nil {
		return s.httpServer.Addr
	}
	return s.listener.Addr().String()
}

// Shutdown stops accepting connections and waits for in-flight requests until
// ctx expires. It is safe to call when the server never started or is already
// stopped.
func (s *Server) Shutdown(ctx context.Context) error {
	if s.listener == nil {
		return nil
	}
	if err := s.httpServer.Shutdown(ctx); err != nil {
		return fmt.Errorf("shutdown http server: %w", err)
	}
	return nil
}
