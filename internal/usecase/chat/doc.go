// Package chat is the chat usecase: it tracks who is connected and fans
// messages out to everyone in the room. It owns no protocol and no network
// code; the HTTP layer supplies a Conn for each connection.
package chat
