package relay

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestNewRelay(t *testing.T) {
	addr := ":8080"
	r := NewRelay(addr)
	if r == nil {
		t.Fatal("expected relay instance, got nil")
	}
	if r.Addr() != addr {
		t.Errorf("expected addr %q, got %q", addr, r.Addr())
	}
}

func TestVersion(t *testing.T) {
	if Version == "" {
		t.Error("expected non-empty version string")
	}
}

func TestWebSocketUpgradeAndValidation(t *testing.T) {
	r := NewRelay(":0")
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	// 1. Missing room parameter should return HTTP 400 Bad Request
	resp, err := http.Get(server.URL + "/ws")
	if err != nil {
		t.Fatalf("unexpected error making HTTP request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("expected status %d for missing room, got %d", http.StatusBadRequest, resp.StatusCode)
	}

	// 2. Valid room parameter should successfully upgrade to WebSocket
	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=test-session-1"
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("failed to dial websocket: %v", err)
	}
	defer conn.Close()

	if resp.StatusCode != http.StatusSwitchingProtocols {
		t.Errorf("expected status 101 Switching Protocols, got %d", resp.StatusCode)
	}
}

func TestBidirectionalMessageForwarding(t *testing.T) {
	r := NewRelay(":0")
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=pair-session"

	connA, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client A failed to dial: %v", err)
	}
	defer connA.Close()

	connB, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client B failed to dial: %v", err)
	}
	defer connB.Close()

	msgA := `{"type":"signal","payload":"c2VuZGVyLW9mZmVy"}`
	if err := connA.WriteMessage(websocket.TextMessage, []byte(msgA)); err != nil {
		t.Fatalf("client A failed to write message: %v", err)
	}

	_, receivedB, err := connB.ReadMessage()
	if err != nil {
		t.Fatalf("client B failed to read message: %v", err)
	}
	if string(receivedB) != msgA {
		t.Errorf("client B expected %s, got %s", msgA, string(receivedB))
	}

	msgB := `{"type":"signal","payload":"cmVjZWl2ZXItYW5zd2Vy"}`
	if err := connB.WriteMessage(websocket.TextMessage, []byte(msgB)); err != nil {
		t.Fatalf("client B failed to write message: %v", err)
	}

	_, receivedA, err := connA.ReadMessage()
	if err != nil {
		t.Fatalf("client A failed to read message: %v", err)
	}
	if string(receivedA) != msgB {
		t.Errorf("client A expected %s, got %s", msgB, string(receivedA))
	}
}

func TestThirdClientRejection(t *testing.T) {
	r := NewRelay(":0")
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=limit-session"

	conn1, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client 1 failed to dial: %v", err)
	}
	defer conn1.Close()

	conn2, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client 2 failed to dial: %v", err)
	}
	defer conn2.Close()

	// Third client attempting to connect should be rejected with HTTP 409 or WebSocket Policy Violation
	conn3, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err == nil && conn3 != nil {
		defer conn3.Close()
		_ = conn3.SetReadDeadline(time.Now().Add(500 * time.Millisecond))
		_, _, readErr := conn3.ReadMessage()
		if !websocket.IsCloseError(readErr, websocket.ClosePolicyViolation) {
			t.Fatalf("expected 3rd client rejected with 409 or close policy violation, got connection without close: %v", readErr)
		}
	} else if resp != nil && resp.StatusCode == http.StatusConflict {
		// HTTP 409 Conflict rejection accepted
	} else if err != nil && websocket.IsCloseError(err, websocket.ClosePolicyViolation) {
		// WebSocket Policy Violation rejection accepted
	} else {
		t.Fatalf("expected 3rd client rejected with 409 or close policy violation, got resp: %v, err: %v", resp, err)
	}

	// Verify peers 1 and 2 can still communicate
	testMsg := `{"type":"signal","payload":"c3RpbGwtYWxpdmU="}`
	if err := conn1.WriteMessage(websocket.TextMessage, []byte(testMsg)); err != nil {
		t.Fatalf("client 1 failed to write message: %v", err)
	}
	_, received2, err := conn2.ReadMessage()
	if err != nil {
		t.Fatalf("client 2 failed to read message: %v", err)
	}
	if string(received2) != testMsg {
		t.Errorf("expected %s, got %s", testMsg, string(received2))
	}
}

func TestDisconnectCleanup(t *testing.T) {
	r := NewRelay(":0")
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=cleanup-session"

	conn1, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client 1 failed to dial: %v", err)
	}

	conn2, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client 2 failed to dial: %v", err)
	}
	defer conn2.Close()

	// Disconnect client 1
	if err := conn1.Close(); err != nil {
		t.Fatalf("failed to close client 1: %v", err)
	}

	// Client 2 should observe connection closure due to peer disconnect
	_ = conn2.SetReadDeadline(time.Now().Add(1 * time.Second))
	_, _, readErr := conn2.ReadMessage()
	if readErr == nil {
		t.Fatal("expected client 2 to receive error/close after peer disconnected, got nil")
	}

	// A new client should now be able to join the room without being rejected with 409
	conn3, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client 3 failed to connect after session purge: %v (resp: %v)", err, resp)
	}
	defer conn3.Close()

	conn4, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client 4 failed to connect after session purge: %v (resp: %v)", err, resp)
	}
	defer conn4.Close()

	msg := `{"type":"signal","payload":"bmV3LXNlc3Npb24="}`
	if err := conn3.WriteMessage(websocket.TextMessage, []byte(msg)); err != nil {
		t.Fatalf("failed to write message: %v", err)
	}
	_, received, err := conn4.ReadMessage()
	if err != nil {
		t.Fatalf("failed to read message: %v", err)
	}
	if string(received) != msg {
		t.Errorf("expected %s, got %s", msg, string(received))
	}
}

func TestInactivityTTLExpiration(t *testing.T) {
	ttl := 100 * time.Millisecond
	r := NewRelay(":0", WithTTL(ttl))
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=ttl-session"

	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("failed to dial: %v", err)
	}
	defer conn.Close()

	// Inactivity TTL should cause conn to be closed
	_ = conn.SetReadDeadline(time.Now().Add(1 * time.Second))
	_, _, readErr := conn.ReadMessage()
	if readErr == nil {
		t.Fatal("expected connection to be closed after inactivity TTL, but read succeeded")
	}

	// Room should now be empty and receptive to new connections
	connNew, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("failed to connect to room after TTL expiration: %v", err)
	}
	defer connNew.Close()
}

func TestEndToEndSignalingRelayIntegration(t *testing.T) {
	r := NewRelay(":0")
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	sessionID := "e2e-session-transfer-01"
	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=" + sessionID

	// 1. Connect Sender (Client A)
	sender, respSender, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("sender failed to connect: %v (resp: %v)", err, respSender)
	}
	defer sender.Close()

	// 2. Connect Receiver (Client B)
	receiver, respReceiver, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("receiver failed to connect: %v (resp: %v)", err, respReceiver)
	}
	defer receiver.Close()

	// 3. Sender sends base64 signaling envelope
	senderMsg := `{"type":"signal","payload":"TExLVEVNLWRzYS1vZmZlci1leGFtcGxl"}`
	if err := sender.WriteMessage(websocket.TextMessage, []byte(senderMsg)); err != nil {
		t.Fatalf("sender failed to send signal envelope: %v", err)
	}

	// 4. Receiver receives exact base64 signaling envelope
	_ = receiver.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, receivedByReceiver, err := receiver.ReadMessage()
	if err != nil {
		t.Fatalf("receiver failed to read signal envelope: %v", err)
	}
	if string(receivedByReceiver) != senderMsg {
		t.Errorf("receiver got %s, expected %s", string(receivedByReceiver), senderMsg)
	}

	// 5. Receiver sends base64 signaling response
	receiverMsg := `{"type":"signal","payload":"TExLVEVNLWRzYS1hbnN3ZXItZXhhbXBsZQ=="}`
	if err := receiver.WriteMessage(websocket.TextMessage, []byte(receiverMsg)); err != nil {
		t.Fatalf("receiver failed to send signal envelope: %v", err)
	}

	// 6. Sender receives exact base64 response envelope
	_ = sender.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, receivedBySender, err := sender.ReadMessage()
	if err != nil {
		t.Fatalf("sender failed to read signal envelope: %v", err)
	}
	if string(receivedBySender) != receiverMsg {
		t.Errorf("sender got %s, expected %s", string(receivedBySender), receiverMsg)
	}

	// 7. Verify 3rd client rejection (HTTP 409 Conflict)
	conn3, resp3, dialErr := websocket.DefaultDialer.Dial(wsURL, nil)
	if conn3 != nil {
		defer conn3.Close()
	}
	if resp3 == nil || resp3.StatusCode != http.StatusConflict {
		t.Fatalf("expected 3rd client rejected with HTTP 409 Conflict, got resp: %v, dialErr: %v", resp3, dialErr)
	}

	// 8. Sender disconnects, triggering immediate session cleanup
	if err := sender.Close(); err != nil {
		t.Fatalf("failed to close sender connection: %v", err)
	}

	// 9. Receiver should detect session termination
	_ = receiver.SetReadDeadline(time.Now().Add(1 * time.Second))
	_, _, peerReadErr := receiver.ReadMessage()
	if peerReadErr == nil {
		t.Fatal("expected receiver to receive connection closure following sender disconnect, got nil")
	}

	// 10. A subsequent client can establish a new session under the same session ID
	newClient1, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("failed to reconnect with purged session ID: %v", err)
	}
	defer newClient1.Close()

	newClient2, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("failed to connect second client to purged session ID: %v", err)
	}
	defer newClient2.Close()
}

func TestBufferedSignalingBeforePeerJoins(t *testing.T) {
	r := NewRelay(":0")
	server := httptest.NewServer(r.Handler())
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws?room=buffered-test-session"

	// 1. Client A (Sender) connects first
	connA, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client A failed to dial: %v", err)
	}
	defer connA.Close()

	// 2. Client A sends offer and ICE candidates while Client B is not yet connected
	offerMsg := `{"type":"offer","payload":{"sdp":"v=0\r\no=alice..."}}`
	if err := connA.WriteMessage(websocket.TextMessage, []byte(offerMsg)); err != nil {
		t.Fatalf("client A failed to write offer: %v", err)
	}

	candMsg := `{"type":"candidate","payload":{"candidate":"candidate:1 1 UDP..."}}`
	if err := connA.WriteMessage(websocket.TextMessage, []byte(candMsg)); err != nil {
		t.Fatalf("client A failed to write candidate: %v", err)
	}

	// 3. Client B (Receiver) connects after messages were sent
	connB, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("client B failed to dial: %v", err)
	}
	defer connB.Close()

	// 4. Client B should immediately receive both buffered messages in order
	_ = connB.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, msg1, err := connB.ReadMessage()
	if err != nil {
		t.Fatalf("client B failed to read 1st buffered message: %v", err)
	}
	if string(msg1) != offerMsg {
		t.Errorf("expected %s, got %s", offerMsg, string(msg1))
	}

	_, msg2, err := connB.ReadMessage()
	if err != nil {
		t.Fatalf("client B failed to read 2nd buffered message: %v", err)
	}
	if string(msg2) != candMsg {
		t.Errorf("expected %s, got %s", candMsg, string(msg2))
	}

	// 5. Client B replies with answer, Client A receives it directly
	answerMsg := `{"type":"answer","payload":{"sdp":"v=0\r\no=bob..."}}`
	if err := connB.WriteMessage(websocket.TextMessage, []byte(answerMsg)); err != nil {
		t.Fatalf("client B failed to write answer: %v", err)
	}

	_ = connA.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, msgAnswer, err := connA.ReadMessage()
	if err != nil {
		t.Fatalf("client A failed to read answer: %v", err)
	}
	if string(msgAnswer) != answerMsg {
		t.Errorf("expected %s, got %s", answerMsg, string(msgAnswer))
	}
}
