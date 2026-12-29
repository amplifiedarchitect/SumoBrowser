// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// sumo-link-phone is Sumo Link's phone half (internal/phone): the Sumo Android app runs it as a child
// process, built as libsumolink.so and started from the APK by the bionic linker (an app can't exec
// files in its data folder on Android 10+; Chromium starts its crashpad handler the same way):
//
//	/system/bin/linker64 <apk>!/lib/arm64-v8a/libsumolink.so --dir <app files>/sumo_link \
//	    --tor "<apk>!/lib/arm64-v8a/libTor.so" --linker /system/bin/linker64 --port 47830
//
// Its first line of stdin is the key that state.bin (the pairing) is encrypted with, 64 hex characters: the app
// keeps it in the phone's key store. Never an argument: those show in the process list.
//
// It prints "READY <port>" once listening on 127.0.0.1 (another port if that one is taken), then answers the lines
// that open and close the links to other PCs (phone.Group.Do), logs to stderr, and exits when stdin closes (the app
// died) or on POST /link/<secret>/quit, stopping tor first.
package main

import (
	"bufio"
	"encoding/hex"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"sumo/link/internal/phone"
)

// version is set at build time (-X main.version=...).
var version = "dev"

func main() {
	fs := flag.NewFlagSet("sumo-link-phone", flag.ExitOnError)
	dir := fs.String("dir", "", "state folder: secret, state.bin, tor/ (created 0700)")
	torExe := fs.String("tor", "", `tor (Android: "<apk>!/lib/arm64-v8a/libTor.so")`)
	linker := fs.String("linker", "", "runs tor (Android: /system/bin/linker64); empty: tor runs itself")
	port := fs.Int("port", 47830, "port on 127.0.0.1 (0: any free one)")
	_ = fs.Parse(os.Args[1:])
	log.SetPrefix("sumo-link-phone: ")
	if *dir == "" || *torExe == "" {
		fmt.Fprintln(os.Stderr, "usage: sumo-link-phone --dir DIR --tor TOR [--linker LINKER] [--port 47830]")
		os.Exit(2)
	}
	stdin := bufio.NewReader(os.Stdin)
	line, _ := stdin.ReadString('\n')
	key, err := hex.DecodeString(strings.TrimSpace(line))
	if err != nil || len(key) != 32 {
		log.Fatal("start: the first line of stdin is not the state's key")
	}
	cfg := phone.Config{Dir: *dir, Key: key, TorExe: *torExe}
	if *linker != "" {
		cfg.Launcher = []string{*linker}
	}
	links := phone.NewGroup(cfg)
	at, err := links.Open(0, *port)
	if err != nil {
		log.Fatalf("start: %v", err)
	}
	log.Printf("%s listening", version)
	fmt.Printf("READY %d\n", at)

	// The app asks for its other PCs on our stdin and holds it: when the app dies, stdin reaches EOF.
	gone := make(chan struct{})
	go func() {
		defer close(gone)
		for {
			line, err := stdin.ReadString('\n')
			if err != nil {
				log.Printf("stdin closed: quitting")
				return
			}
			fmt.Println(links.Do(line))
		}
	}()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	select {
	case <-gone:
	case <-sig:
	case <-links.Over(0):
	}
	links.Stop()
	log.Printf("stopped")
}
