// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// sumo-link is Sumo Link's helper on the PC: it runs its own tor with an onion
// service that only paired phones can read, and serves them the user's local
// AI model and sync their browser with this one (Feature 3). It runs while the Sumo Link switch is on and
// the browser that started it runs (--owner): nothing of Sumo runs after Sumo quits. No window ever
// (built -H windowsgui).
//
//	sumo-link run --data "<User Data>\Sumo Link" --tor "<install>\SumoTor\tor.exe" [--owner PID] [--rotate-after 720h]
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"time"

	"sumo/link/internal/link"
	"sumo/link/internal/syncsrv"
	"sumo/link/internal/tor"
)

// version is set at build time (-X main.version=...).
var version = "dev"

func main() {
	args := os.Args[1:]
	if len(args) == 0 || args[0] != "run" {
		fmt.Fprintln(os.Stderr, "usage: sumo-link run --data DIR --tor TOR_EXE [--owner PID] [--rotate-after DUR] [--pair-ttl DUR]")
		os.Exit(2)
	}
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	data := fs.String("data", "", "data folder (<User Data>\\Sumo Link)")
	torExe := fs.String("tor", "", "tor.exe")
	owner := fs.Int("owner", 0, "process id of the browser that started this helper: the helper stops when it ends")
	rotate := fs.Duration("rotate-after", 30*24*time.Hour, "phone key age that asks the phone to rotate (tests shorten it)")
	pairTTL := fs.Duration("pair-ttl", 10*time.Minute, "how long an unused pairing (its QR and code) lives (tests shorten it; at most 10m)")
	_ = fs.Parse(args[1:])
	if *data == "" || *torExe == "" {
		fmt.Fprintln(os.Stderr, "sumo-link run: --data and --tor are required")
		os.Exit(2)
	}
	if err := os.MkdirAll(*data, 0o700); err != nil {
		os.Exit(1)
	}
	setupLog(filepath.Join(*data, "sumo-link.log"))
	if !shouldStart(*data, processGone) {
		return
	}
	if *pairTTL <= 0 || *pairTTL > 10*time.Minute {
		*pairTTL = 10 * time.Minute
	}
	if err := run(*data, *torExe, *owner, *rotate, *pairTTL); err != nil {
		log.Printf("exit: %v", err)
		os.Exit(1)
	}
}

func run(data, torExe string, owner int, rotate, pairTTL time.Duration) error {
	srv, err := link.New(link.Config{DataDir: data, Version: version, RotateAfter: rotate, PairTTL: pairTTL,
		NewLinks: newLinks(torExe)})
	if err != nil {
		return err
	}
	// The sync server (Feature 3): sync.db holds the browsers' encrypted items.
	syncsrv.SetLogOutput(log.Writer())
	store, err := syncsrv.Open(filepath.Join(data, "sync.db"), srv.SyncChain)
	if err != nil {
		return err
	}
	defer store.Close()
	srv.AttachSync(store)
	defer srv.Shutdown()
	// Linked to another computer before: its half starts again, before the control API answers, so that
	// API never says "not linked" of a computer that is.
	srv.StartLink()
	if err := srv.Listen(); err != nil {
		return err
	}
	log.Printf("sumo-link %s listening (control.json written)", version)

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt)
	go func() { <-sig; srv.Shutdown() }()
	if owner > 0 {
		go stopWithOwner(owner, processGone, srv.Shutdown)
	}
	go func() {
		for range time.Tick(time.Minute) {
			srv.Sweep()
		}
	}()

	// Keep tor running: if it exits, start it again and re-add the services.
	for {
		p, err := tor.Start(context.Background(), tor.Options{Exe: torExe, DataDir: filepath.Join(data, "tor")})
		if err != nil {
			log.Printf("tor: %v", err)
		} else {
			p.Ctrl.OnEvent(srv.OnTorEvent)
			if _, err := p.Ctrl.Do("SETEVENTS HS_DESC"); err != nil {
				log.Printf("SETEVENTS: %v", err)
			}
			if err := srv.SetTor(p.Ctrl); err != nil {
				log.Printf("onion: %v", err)
			}
			log.Printf("tor started")
			select {
			case <-srv.Done():
				p.Stop()
				return nil
			case <-p.Exited():
				log.Printf("tor exited; starting it again")
			}
		}
		select {
		case <-srv.Done():
			return nil
		case <-time.After(5 * time.Second):
		}
	}
}

// stopWithOwner stops the helper once the browser that started it has ended, however it ended (Quit, a
// crash, a kill): no Sumo program runs after Sumo.
func stopWithOwner(owner int, gone func(pid int, timeout time.Duration) bool, stop func()) {
	for !gone(owner, time.Hour) {
	}
	log.Printf("the browser (pid %d) is gone: stopping", owner)
	stop()
}

// setupLog writes to sumo-link.log (started over past 5 MB): there is no console.
func setupLog(path string) {
	if fi, err := os.Stat(path); err == nil && fi.Size() > 5<<20 {
		_ = os.Remove(path)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		log.SetOutput(io.Discard)
		return
	}
	log.SetOutput(f)
	log.SetFlags(log.LstdFlags | log.LUTC)
}
