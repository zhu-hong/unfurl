package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// decodeError requires a protocol-shaped error body and returns it.
func decodeError(t *testing.T, rec *httptest.ResponseRecorder) errorBody {
	t.Helper()
	var body errorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body is not an error envelope: %v (%s)", err, rec.Body.String())
	}
	return body.Error
}

func TestAnalyseMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

func TestPlaylistMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/playlist", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

func TestOpenRejectsNonJSONBody(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader("not json"))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeBadRequest {
		t.Fatalf("code = %q, want %q", got, CodeBadRequest)
	}
}

func TestOpenRejectsEmptyURL(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

// The usecase only returns known errors over HTTP, so the 500 branch needs a
// direct call to keep CodeInternal covered by a test.
func TestUnknownUsecaseErrorIsInternal(t *testing.T) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	abortWithUsecaseError(c, errors.New("boom"))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if got := decodeError(t, rec).Code; got != CodeInternal {
		t.Fatalf("code = %q, want %q", got, CodeInternal)
	}
}
