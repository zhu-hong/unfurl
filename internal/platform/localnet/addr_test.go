package localnet

import (
	"net"
	"testing"
)

func TestIPv4ReturnsAValidAddressOrNothing(t *testing.T) {
	ip, ok := IPv4()
	if !ok {
		return
	}
	parsed := net.ParseIP(ip)
	if parsed == nil || parsed.To4() == nil {
		t.Fatalf("IPv4() = %q, want an IPv4 address", ip)
	}
	if parsed.IsLoopback() {
		t.Fatalf("IPv4() = %q, must not be loopback", ip)
	}
}
