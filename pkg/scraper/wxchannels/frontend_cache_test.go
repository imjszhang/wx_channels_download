package wxchannels

import (
	"encoding/json"
	"testing"
	"time"
)

func TestFrontendFailureDoesNotPoisonSearchOrHistoryCache(t *testing.T) {
	for _, kind := range []string{"search", "history"} {
		t.Run(kind, func(t *testing.T) {
			c := NewClient(ClientOptions{})
			ws := &WebsocketClient{Send: make(chan []byte, 1)}
			c.ws_clients[ws] = true
			key := "channels:play_history:"
			call := func() (json.RawMessage, error) { return c.FetchChannelsPlayHistory("") }
			if kind == "search" {
				key = "channels:contact_list:test:"
				call = func() (json.RawMessage, error) { return c.SearchChannelsContact("test", "") }
			}
			failure := json.RawMessage(`{"errCode":1011,"errMsg":"API not loaded"}`)
			success := json.RawMessage(`{"errCode":0,"data":{"items":[]}}`)
			// Also reject stale errors cached by a previous request.
			c.cache.Set(key, failure, time.Minute)
			for _, reply := range []json.RawMessage{failure, success} {
				done := make(chan struct {
					raw json.RawMessage
					err error
				}, 1)
				go func() {
					r, e := call()
					done <- struct {
						raw json.RawMessage
						err error
					}{r, e}
				}()
				select {
				case msg := <-ws.Send:
					var req struct {
						Data ClientWebsocketRequestBody `json:"data"`
					}
					if err := json.Unmarshal(msg, &req); err != nil {
						t.Fatal(err)
					}
					c.requests_mu.Lock()
					ch := c.requests[req.Data.ID]
					c.requests_mu.Unlock()
					ch <- ClientWebsocketResponse{Id: req.Data.ID, Data: reply}
				case <-time.After(time.Second):
					t.Fatal("request reused cached error instead of calling frontend")
				}
				select {
				case r := <-done:
					if r.err != nil || string(r.raw) != string(reply) {
						t.Fatalf("unexpected response: %s, %v", r.raw, r.err)
					}
				case <-time.After(time.Second):
					t.Fatal("request did not complete")
				}
			}
			delete(c.ws_clients, ws)
			r, err := call()
			if err != nil || string(r) != string(success) {
				t.Fatalf("successful data was not cached: %s, %v", r, err)
			}
		})
	}
}
