package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func uploadChatFileRequest(t *testing.T, server string, id, name, fileName, body string) *http.Response {
	t.Helper()

	endpoint := server + "/api/files?id=" + url.QueryEscape(id) +
		"&name=" + url.QueryEscape(name) +
		"&filename=" + url.QueryEscape(fileName)
	req, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(body))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Content-Type", "text/plain")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("upload: %v", err)
	}
	return resp
}

func TestUploadChatFileBroadcasts(t *testing.T) {
	server, _ := chatServer(t, 20)

	a := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, a)
	readFrame[membersFrame](t, a)

	resp := uploadChatFileRequest(t, server.URL, "client-a", "甲", "截图.png", "hello")
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("status = %d, body = %s", resp.StatusCode, readBody(t, resp.Body))
	}

	var file fileDTO
	if err := json.NewDecoder(resp.Body).Decode(&file); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if file.Name != "截图.png" || file.Size != 5 || file.Mime != "text/plain" {
		t.Fatalf("file = %+v", file)
	}
	if !strings.HasPrefix(file.URL, server.URL+"/api/files/") {
		t.Fatalf("url = %q, want a URL on the request host", file.URL)
	}

	msg := readFrame[messageFrame](t, a)
	if msg.Kind != "file" || msg.From.ID != "client-a" || msg.From.Name != "甲" {
		t.Fatalf("broadcast = %+v", msg)
	}
	if msg.File == nil || msg.File.Name != "截图.png" || msg.File.URL != file.URL {
		t.Fatalf("broadcast file = %+v", msg.File)
	}
}

func TestDownloadChatFile(t *testing.T) {
	server, _ := chatServer(t, 20)

	uploaded := uploadChatFileRequest(t, server.URL, "client-a", "甲", "a.txt", "hello")
	defer uploaded.Body.Close()
	if uploaded.StatusCode != http.StatusCreated {
		t.Fatalf("upload status = %d", uploaded.StatusCode)
	}
	var file fileDTO
	if err := json.NewDecoder(uploaded.Body).Decode(&file); err != nil {
		t.Fatalf("decode: %v", err)
	}

	resp, err := http.Get(file.URL)
	if err != nil {
		t.Fatalf("download: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	if got := resp.Header.Get("Content-Type"); got != "text/plain" {
		t.Fatalf("content-type = %q", got)
	}
	if body := readBody(t, resp.Body); body != "hello" {
		t.Fatalf("body = %q", body)
	}
}

func TestDownloadChatFileMissing(t *testing.T) {
	server, _ := chatServer(t, 20)

	resp, err := http.Get(server.URL + "/api/files/missing")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusNotFound)
	}
	var body errorResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Error.Code != CodeNotFound {
		t.Fatalf("code = %q, want %q", body.Error.Code, CodeNotFound)
	}
}

func TestUploadChatFileRejectsBadInput(t *testing.T) {
	server, _ := chatServer(t, 20)

	cases := []string{
		server.URL + "/api/files?name=%E7%94%B2&filename=a.txt",
		server.URL + "/api/files?id=short&name=%E7%94%B2&filename=a.txt",
		server.URL + "/api/files?id=client-a&name=%E7%94%B2",
	}
	for _, endpoint := range cases {
		resp, err := http.Post(endpoint, "text/plain", strings.NewReader("x"))
		if err != nil {
			t.Fatalf("post %s: %v", endpoint, err)
		}
		body := readBody(t, resp.Body)
		resp.Body.Close()

		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("%s status = %d, body = %s", endpoint, resp.StatusCode, body)
		}
	}
}

func readBody(t *testing.T, r io.Reader) string {
	t.Helper()
	data, err := io.ReadAll(r)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	return string(data)
}
