// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build ios

// sumo-link-ios is Sumo Link's phone half (internal/phone) as a library inside the iPhone app, which may not start
// programs: tor runs in the app too, and the browser that the PC's agent works in is the app itself. Built with
// -buildmode=c-archive; tor's own library is linked in by the app.
//
// Text goes in and out as C strings. What the app gets back it frees with free().
package main

/*
#include <stdint.h>
#include <stdlib.h>
#include <tor_api.h>

// A message of the PC's agent for the browser; NULL when its connection is over. The app copies what it keeps.
typedef void (*sumo_link_receive)(int64_t connection, const char *message);

static void call_receive(sumo_link_receive receive, int64_t connection, const char *message) {
	receive(connection, message);
}
*/
import "C"

import (
	"errors"
	"fmt"
	"sync"
	"unsafe"

	"sumo/link/internal/phone"
)

var (
	mu      sync.Mutex
	links   *phone.Group
	browser *phone.AppBrowser

	torMu sync.Mutex // tor runs once at a time in a process
)

func main() {}

// SumoLinkStart gets the links ready, with their folder and the 32-byte key of their state files. SumoLinkOpen starts
// each one.
//
//export SumoLinkStart
func SumoLinkStart(dir *C.char, key *C.uint8_t, receive C.sumo_link_receive) {
	mu.Lock()
	defer mu.Unlock()
	if links != nil {
		return
	}
	browser = &phone.AppBrowser{
		Receive: func(connection int64, message []byte) {
			text := C.CString(string(message))
			defer C.free(unsafe.Pointer(text))
			C.call_receive(receive, C.int64_t(connection), text)
		},
		Closed: func(connection int64) { C.call_receive(receive, C.int64_t(connection), nil) },
	}
	links = phone.NewGroup(phone.Config{Dir: C.GoString(dir), Key: C.GoBytes(unsafe.Pointer(key), 32), RunTor: runTor, Browser: browser})
}

// SumoLinkOpen starts the link to PC number pc on 127.0.0.1:port (another port when that one is taken). It gives the
// port, or 0 and the reason in *problem. A link that runs already gives its own port.
//
//export SumoLinkOpen
func SumoLinkOpen(pc, port C.int, problem **C.char) C.int {
	mu.Lock()
	group := links
	mu.Unlock()
	err := errors.New("the link has not started")
	got := 0
	if group != nil {
		got, err = group.Open(int(pc), int(port))
	}
	if err != nil {
		*problem = C.CString(err.Error())
		return 0
	}
	return C.int(got)
}

// SumoLinkClose ends the link to PC number pc and waits for it. Its files stay.
//
//export SumoLinkClose
func SumoLinkClose(pc C.int) {
	mu.Lock()
	group := links
	mu.Unlock()
	if group != nil {
		group.Close(int(pc))
	}
}

// SumoLinkStop stops every link and tor, and waits for all.
//
//export SumoLinkStop
func SumoLinkStop() {
	mu.Lock()
	group := links
	links, browser = nil, nil
	mu.Unlock()
	if group != nil {
		group.Stop()
	}
}

// SumoLinkSend passes an answer or an event of the browser to the PC. It never waits.
//
//export SumoLinkSend
func SumoLinkSend(connection C.int64_t, message *C.char) {
	mu.Lock()
	app := browser
	mu.Unlock()
	if app != nil {
		app.Send(int64(connection), []byte(C.GoString(message)))
	}
}

// runTor is tor's main function. It returns when tor is told to stop over its control port.
func runTor(args []string) error {
	torMu.Lock()
	defer torMu.Unlock()
	argv := C.malloc(C.size_t(len(args)) * C.size_t(unsafe.Sizeof(uintptr(0))))
	defer C.free(argv)
	list := unsafe.Slice((**C.char)(argv), len(args))
	for i, arg := range args {
		list[i] = C.CString(arg)
		defer C.free(unsafe.Pointer(list[i]))
	}
	config := C.tor_main_configuration_new()
	if config == nil {
		return errors.New("tor: no memory")
	}
	defer C.tor_main_configuration_free(config)
	if C.tor_main_configuration_set_command_line(config, C.int(len(args)), (**C.char)(argv)) != 0 {
		return errors.New("tor: bad command line")
	}
	if code := C.tor_run_main(config); code != 0 {
		return fmt.Errorf("tor ended with code %d", code)
	}
	return nil
}
