// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package tor

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Process is a tor this program started and controls. tor exits with us:
// TAKEOWNERSHIP ties it to the control connection, and
// __OwningControllerProcess to our process id.
type Process struct {
	Ctrl    *Controller
	DataDir string
	kill    func()
	exited  chan struct{}
}

// Options for Start.
type Options struct {
	Exe     string   // tor.exe
	DataDir string   // its DataDirectory (created)
	Extra   []string // extra torrc lines (e.g. "SocksPort auto", "ClientOnionAuthDir ...")
	// Launcher runs Exe: Android's [/system/bin/linker64] starts tor straight from the APK
	// ("<apk>!/lib/arm64-v8a/libTor.so"; an app can't exec files in its data folder). Empty: Exe runs itself.
	Launcher []string
	// Run runs tor inside this process and returns when tor ends (iOS starts no programs). Nil: Exe is started.
	Run func(args []string) error
}

// Start launches tor with its own torrc, waits for its control port and
// authenticates. It never opens a window (sysproc_windows.go).
func Start(ctx context.Context, o Options) (*Process, error) {
	dir, err := filepath.Abs(o.DataDir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	portFile := filepath.Join(dir, "control-port")
	cookie := filepath.Join(dir, "control_auth_cookie")
	// The last run's port and cookie open nothing: a tor that was ended leaves them.
	_ = os.Remove(portFile)
	_ = os.Remove(cookie)
	torrc := []string{
		"DataDirectory " + quote(dir),
		"ControlPort auto",
		"ControlPortWriteToFile " + quote(portFile),
		"CookieAuthentication 1",
		"CookieAuthFile " + quote(cookie),
		// Tor reads escapes only in a value quoted whole: quote "notice file <path>", not the path.
		"Log " + quote("notice file "+filepath.Join(dir, "tor.log")),
		"AvoidDiskWrites 1",
		fmt.Sprintf("__OwningControllerProcess %d", os.Getpid()),
	}
	if !hasKey(o.Extra, "SocksPort") {
		torrc = append(torrc, "SocksPort 0")
	}
	if o.Run != nil {
		torrc = append(torrc, "__DisableSignalHandlers 1") // the signals are the app's
	}
	torrc = append(torrc, o.Extra...)
	rc := filepath.Join(dir, "torrc")
	if err := os.WriteFile(rc, []byte(strings.Join(torrc, "\n")+"\n"), 0o600); err != nil {
		return nil, err
	}
	p := &Process{DataDir: dir, kill: func() {}, exited: make(chan struct{})}
	if o.Run != nil {
		go func() { _ = o.Run([]string{"tor", "-f", rc}); close(p.exited) }()
	} else if err := p.startExe(o, rc); err != nil {
		return nil, err
	}

	addr, err := waitFiles(ctx, portFile, cookie, p.exited)
	if err != nil {
		p.Kill()
		return nil, fmt.Errorf("%w (log: %s)", err, filepath.Join(dir, "tor.log"))
	}
	ctrl, err := Dial(addr)
	if err != nil {
		p.Kill()
		return nil, err
	}
	if err := ctrl.AuthenticateCookie(cookie); err != nil {
		p.Kill()
		return nil, err
	}
	if r, err := ctrl.Do("TAKEOWNERSHIP"); err != nil || r.Err() != nil {
		p.Kill()
		return nil, fmt.Errorf("tor: TAKEOWNERSHIP: %v %v", err, r.Err())
	}
	p.Ctrl = ctrl
	return p, nil
}

// startExe starts tor as a process of its own.
func (p *Process) startExe(o Options, rc string) error {
	// Tor's GeoIP files sit next to the binary in Sumo's SumoTor folder.
	args := []string{"-f", rc}
	if geo := filepath.Join(filepath.Dir(o.Exe), "geoip"); fileExists(geo) {
		args = append(args, "GeoIPFile", geo, "GeoIPv6File", geo+"6")
	}
	name := o.Exe
	if n := len(o.Launcher); n > 0 {
		name, args = o.Launcher[0], append(append(o.Launcher[1:n:n], o.Exe), args...)
	}
	cmd := exec.Command(name, args...)
	cmd.Dir = p.DataDir
	torPath := cmd.Path
	if len(o.Launcher) > 0 {
		torPath = o.Exe
	}
	platformCmd(cmd, torPath)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("tor: start %s: %w", o.Exe, err)
	}
	p.kill = func() { _ = cmd.Process.Kill() }
	go func() { _ = cmd.Wait(); close(p.exited) }()
	return nil
}

// WaitBootstrap waits until tor reports 100% or the context ends.
func (p *Process) WaitBootstrap(ctx context.Context) error {
	for {
		n, err := p.Ctrl.Bootstrap()
		if err == nil && n >= 100 {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("tor: bootstrap at %d%%: %w", n, ctx.Err())
		case <-p.exited:
			return errors.New("tor exited")
		case <-time.After(500 * time.Millisecond):
		}
	}
}

// Exited is closed when tor's process ends.
func (p *Process) Exited() <-chan struct{} { return p.exited }

// Stop asks tor to exit, then kills it if it lingers.
func (p *Process) Stop() {
	if p.Ctrl != nil {
		_, _ = p.Ctrl.Do("SIGNAL HALT")
		_ = p.Ctrl.Close()
	}
	select {
	case <-p.exited:
	case <-time.After(5 * time.Second):
		p.Kill()
	}
}

// Kill ends tor at once. (Inside this process it ends by itself: its owning controller is gone.)
func (p *Process) Kill() { p.kill() }

// cookieSize is the length of tor's cookie.
const cookieSize = 32

// waitFiles waits for the control port's address and for the cookie, which tor may write after it.
func waitFiles(ctx context.Context, portFile, cookie string, exited <-chan struct{}) (string, error) {
	deadline := time.After(90 * time.Second)
	for {
		b, err := os.ReadFile(portFile)
		if c, cookieErr := os.Stat(cookie); err == nil && cookieErr == nil && c.Size() == cookieSize {
			for _, l := range strings.Split(string(b), "\n") {
				if v, ok := strings.CutPrefix(strings.TrimSpace(l), "PORT="); ok {
					return v, nil
				}
			}
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-exited:
			return "", errors.New("tor exited before opening its control port")
		case <-deadline:
			return "", errors.New("tor: no control port after 90 s")
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func quote(p string) string {
	return `"` + strings.ReplaceAll(strings.ReplaceAll(p, `\`, `\\`), `"`, `\"`) + `"`
}

func hasKey(lines []string, key string) bool {
	for _, l := range lines {
		if strings.HasPrefix(strings.TrimSpace(l), key+" ") {
			return true
		}
	}
	return false
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}
