//go:build windows

package tray

import (
	"fmt"
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

func platformVersion() string {
	executable, err := os.Executable()
	if err != nil {
		return ""
	}

	var zero windows.Handle
	size, err := windows.GetFileVersionInfoSize(executable, &zero)
	if err != nil || size == 0 {
		return ""
	}

	buffer := make([]byte, size)
	if err := windows.GetFileVersionInfo(executable, 0, size, unsafe.Pointer(&buffer[0])); err != nil {
		return ""
	}

	var fixed *windows.VS_FIXEDFILEINFO
	fixedSize := uint32(unsafe.Sizeof(*fixed))
	if err := windows.VerQueryValue(unsafe.Pointer(&buffer[0]), `\`, unsafe.Pointer(&fixed), &fixedSize); err != nil || fixed == nil {
		return ""
	}

	return fmt.Sprintf("%d.%d.%d",
		fixed.FileVersionMS>>16,
		fixed.FileVersionMS&0xffff,
		fixed.FileVersionLS>>16)
}
