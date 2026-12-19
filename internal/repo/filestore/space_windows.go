//go:build windows

package filestore

import (
	"math"

	"golang.org/x/sys/windows"
)

func freeSpace(dir string) (int64, error) {
	path, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return 0, err
	}
	var freeToCaller, total, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(path, &freeToCaller, &total, &totalFree); err != nil {
		return 0, err
	}
	if freeToCaller > math.MaxInt64 {
		return math.MaxInt64, nil
	}
	return int64(freeToCaller), nil
}
