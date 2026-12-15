/**
 * Windows UI Interact Adapter — allowlisted Paint drawing only.
 * NOT an Agent Runtime. Core must not call Win32 APIs except through this module.
 * Never interpolates free-form user text into PowerShell.
 */
import { spawn } from "node:child_process";
import { access, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PaintColor, PaintSubject } from "@/lib/action-platform/windows-paint";

export type PaintUiInteractResult = {
  ok: boolean;
  status: "drawn" | "skipped" | "failed" | "unsupported_platform";
  message: string;
  /** True when mouse/keyboard strokes were attempted against mspaint. */
  uiInteracted: boolean;
  scriptPath: string | null;
  /** Screen size and paper rectangle seen before the pointer moved. */
  perception?: string;
};

export type PaintUiInteractDeps = {
  runPowerShell?: (scriptPath: string) => Promise<{ ok: boolean; detail: string; stdout: string }>;
};

const COLOR_INDEX: Record<PaintColor, number> = {
  // Approximate palette slot — script uses fixed RGB brush via default tool
  red: 1,
  blue: 2,
  green: 3,
  black: 4,
};

/** Fixed PowerShell — subject/color are switch indices only (never raw utterance). */
function buildPaintDrawScript(input: {
  subject: string;
  color: PaintColor;
  savePath: string;
  /** mspaint PID we just launched. 0 is rejected so an older Paint is not used. */
  targetPid: number;
  /** Digits-only scanline plan: x1,y1,x2,y2;... in 0..1 */
  strokePlan: string;
}): string {
  const subjectCode =
    input.subject === "car"
      ? 2
      : input.subject === "star"
        ? 3
        : input.subject === "spaceship"
          ? 4
          : input.subject === "building"
            ? 5
            : input.subject === "shape"
              ? 6
              : input.subject === "rocket"
                ? 1
                : 7;
  const colorCode = COLOR_INDEX[input.color] ?? 1;
  const targetPid = Number.isInteger(input.targetPid) && input.targetPid > 0 ? input.targetPid : 0;
  const strokePlan =
    /^(?:[1-6]:)?\d\.\d{3},\d\.\d{3},\d\.\d{3},\d\.\d{3}(?:;(?:[1-6]:)?\d\.\d{3},\d\.\d{3},\d\.\d{3},\d\.\d{3})*$/.test(
      input.strokePlan,
    )
      ? input.strokePlan
      : "";
  // Escape for PowerShell single-quoted path
  const savePath = input.savePath.replace(/'/g, "''");

  return `# Rimvio Paint UI Interact — allowlisted, no user string interpolation
$ErrorActionPreference = 'Stop'
$SubjectCode = ${subjectCode}
$ColorCode = ${colorCode}
$SavePath = '${savePath}'
$TargetPid = ${targetPid}
$StrokePlan = '${strokePlan}'

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RimvioPaintUi {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT pt);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint uPeriod);
  [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint uPeriod);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public struct POINT { public int X; public int Y; }
  public const uint LEFTDOWN = 0x0002;
  public const uint LEFTUP = 0x0004;
}
"@

function Find-PaintWindow {
  if ($TargetPid -le 0) { return [IntPtr]::Zero }
  $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
  if (-not $proc) { return [IntPtr]::Zero }
  if ($proc.MainWindowHandle -eq 0) { return [IntPtr]::Zero }
  return [IntPtr]$proc.MainWindowHandle
}

function Click-At([int]$x,[int]$y) {
  [RimvioPaintUi]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 30
  [RimvioPaintUi]::mouse_event([RimvioPaintUi]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [RimvioPaintUi]::mouse_event([RimvioPaintUi]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
}

function Stroke([int]$x1,[int]$y1,[int]$x2,[int]$y2) {
  if ($x1 -lt $left) { $x1 = $left } ; if ($x1 -gt $right) { $x1 = $right }
  if ($x2 -lt $left) { $x2 = $left } ; if ($x2 -gt $right) { $x2 = $right }
  if ($y1 -lt $top) { $y1 = $top } ; if ($y1 -gt $bottom) { $y1 = $bottom }
  if ($y2 -lt $top) { $y2 = $top } ; if ($y2 -gt $bottom) { $y2 = $bottom }
  [RimvioPaintUi]::SetCursorPos($x1, $y1) | Out-Null
  Start-Sleep -Milliseconds 1
  [RimvioPaintUi]::mouse_event([RimvioPaintUi]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
  $dist = [math]::Abs($x2 - $x1) + [math]::Abs($y2 - $y1)
  $steps = [math]::Max(3, [int]($dist / 16))
  for ($i = 1; $i -le $steps; $i++) {
    $x = [int]($x1 + ($x2 - $x1) * $i / $steps)
    $y = [int]($y1 + ($y2 - $y1) * $i / $steps)
    [RimvioPaintUi]::SetCursorPos($x, $y) | Out-Null
    Start-Sleep -Milliseconds 1
  }
  [RimvioPaintUi]::mouse_event([RimvioPaintUi]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
}

$deadline = (Get-Date).AddSeconds(8)
$hwnd = [IntPtr]::Zero
while ((Get-Date) -lt $deadline) {
  $hwnd = Find-PaintWindow
  if ($hwnd -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 250
}
if ($hwnd -eq [IntPtr]::Zero) {
  Write-Output 'FAIL:paint_window_not_found'
  exit 2
}

[RimvioPaintUi]::ShowWindow($hwnd, 9) | Out-Null
[RimvioPaintUi]::SetWindowPos($hwnd, [IntPtr]::Zero, 200, 60, 980, 740, 0x0040) | Out-Null
[RimvioPaintUi]::SetForegroundWindow($hwnd) | Out-Null
Start-Sleep -Milliseconds 700

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Forms;
public class RimvioScreen {
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT wr);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public struct POINT { public int X; public int Y; }
  public static bool Covers(int x, int y, uint pid) {
    POINT p = new POINT();
    p.X = x;
    p.Y = y;
    IntPtr h = WindowFromPoint(p);
    if (h == IntPtr.Zero) return false;
    uint got;
    GetWindowThreadProcessId(h, out got);
    return got == pid;
  }
  public static string Perceive(IntPtr hwnd) {
    var vs = SystemInformation.VirtualScreen;
    RECT wr;
    if (!GetWindowRect(hwnd, out wr)) {
      return "none," + vs.Width + "," + vs.Height + "," + vs.X + "," + vs.Y;
    }
    int winW = wr.Right - wr.Left;
    int winH = wr.Bottom - wr.Top;
    if (winW < 40 || winH < 40) {
      return "none," + vs.Width + "," + vs.Height + "," + vs.X + "," + vs.Y;
    }
    using (var bmp = new Bitmap(winW, winH, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc();
        bool printed = PrintWindow(hwnd, hdc, 2);
        g.ReleaseHdc(hdc);
        if (!printed) {
          g.CopyFromScreen(wr.Left, wr.Top, 0, 0, new Size(winW, winH), CopyPixelOperation.SourceCopy);
        }
      }
      var bits = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
      int stride = bits.Stride;
      int length = Math.Abs(stride) * bmp.Height;
      byte[] buf = new byte[length];
      System.Runtime.InteropServices.Marshal.Copy(bits.Scan0, buf, 0, length);
      bmp.UnlockBits(bits);
      int x0 = 0;
      int y0 = 0;
      int x1 = bmp.Width - 1;
      int y1 = bmp.Height - 1;
      int best = 0, bl = 0, bt = 0, br = 0, bb = 0;
      int runL = -1, runR = -1, runT = -1, runB = -1;
      for (int y = y0; y <= y1; y++) {
        int row = y * stride;
        int curL = -1, curR = -1, spanL = -1, spanR = -1, spanW = 0;
        for (int x = x0; x <= x1; x++) {
          int i = row + x * 3;
          if (i < 0 || i + 2 >= buf.Length) continue;
          bool paper = buf[i] >= 250 && buf[i + 1] >= 250 && buf[i + 2] >= 250;
          if (paper) {
            if (curL < 0) curL = x;
            curR = x;
          } else if (curL >= 0) {
            int w = curR - curL + 1;
            if (w > spanW) { spanW = w; spanL = curL; spanR = curR; }
            curL = -1;
          }
        }
        if (curL >= 0) {
          int w = curR - curL + 1;
          if (w > spanW) { spanW = w; spanL = curL; spanR = curR; }
        }
        if (spanW >= 80) {
          if (runL < 0) { runL = spanL; runR = spanR; runT = y; runB = y; }
          else {
            int overlap = Math.Min(runR, spanR) - Math.Max(runL, spanL);
            int minW = Math.Min(runR - runL, spanR - spanL);
            if (overlap > minW * 6 / 10 && y <= runB + 3) {
              if (spanL < runL) runL = spanL;
              if (spanR > runR) runR = spanR;
              runB = y;
            } else {
              int area = (runR - runL) * (runB - runT);
              if (area > best && (runB - runT) >= 40) { best = area; bl = runL; bt = runT; br = runR; bb = runB; }
              runL = spanL; runR = spanR; runT = y; runB = y;
            }
          }
        }
      }
      if (runL >= 0) {
        int area = (runR - runL) * (runB - runT);
        if (area > best && (runB - runT) >= 40) { best = area; bl = runL; bt = runT; br = runR; bb = runB; }
      }
      if (best < 3200) return "none," + vs.Width + "," + vs.Height + "," + vs.X + "," + vs.Y;
      return (wr.Left + bl) + "," + (wr.Top + bt) + "," + (wr.Left + br) + "," + (wr.Top + bb) + "," + vs.Width + "," + vs.Height + "," + vs.X + "," + vs.Y;
    }
  }
  static string ReadSwatches(Bitmap bmp, RECT wr) {
      var bits = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
      int stride = bits.Stride;
      byte[] buf = new byte[Math.Abs(stride) * bmp.Height];
      System.Runtime.InteropServices.Marshal.Copy(bits.Scan0, buf, 0, buf.Length);
      bmp.UnlockBits(bits);
      int[,] targets = new int[,] {
        {1,255,0,0},{1,220,38,38},{1,237,28,36},{1,192,0,0},
        {2,0,112,255},{2,0,0,255},{2,0,176,240},{2,0,162,232},{2,68,114,196},
        {3,255,128,0},{3,255,165,0},{3,255,127,39},
        {4,255,255,0},{4,255,220,0},{4,255,242,0},
        {5,128,0,0},{5,153,27,27},
        {6,0,0,0}
      };
      int[] best = new int[7];
      int[] bx = new int[7];
      int[] by = new int[7];
      for (int i = 0; i < 7; i++) best[i] = 9999;
      int yMax = Math.Min(bmp.Height - 6, 280);
      int nTargets = targets.GetLength(0);
      for (int t = 0; t < nTargets; t++) {
        int code = targets[t,0];
        int tr = targets[t,1], tg = targets[t,2], tb = targets[t,3];
        for (int y = 24; y < yMax; y += 2) {
          for (int x = 8; x < bmp.Width - 8; x += 2) {
            int i = y * stride + x * 3;
            if (i < 0 || i + 2 >= buf.Length) continue;
            int dist = Math.Abs(buf[i+2] - tr) + Math.Abs(buf[i+1] - tg) + Math.Abs(buf[i] - tb);
            if (dist > 70 || dist >= best[code]) continue;
            int n = 0, ar = 0, ag = 0, ab = 0, maxD = 0;
            for (int dy = -3; dy <= 3; dy++) {
              for (int dx = -3; dx <= 3; dx++) {
                int j = (y + dy) * stride + (x + dx) * 3;
                if (j < 0 || j + 2 >= buf.Length) continue;
                int rr = buf[j+2], gg = buf[j+1], bb = buf[j];
                ar += rr; ag += gg; ab += bb; n++;
                int d = Math.Abs(rr - tr) + Math.Abs(gg - tg) + Math.Abs(bb - tb);
                if (d > maxD) maxD = d;
              }
            }
            if (n < 20 || maxD > 80) continue;
            int avg = Math.Abs(ar / n - tr) + Math.Abs(ag / n - tg) + Math.Abs(ab / n - tb);
            if (code == 6 && (ar + ag + ab) / n > 40) continue;
            if (avg < best[code]) { best[code] = avg; bx[code] = x; by[code] = y; }
          }
        }
      }
      var sb = new System.Text.StringBuilder();
      for (int code = 1; code <= 6; code++) {
        if (best[code] > 55) continue;
        if (sb.Length > 0) sb.Append(';');
        sb.Append(code).Append('=').Append(wr.Left + bx[code]).Append(',').Append(wr.Top + by[code]);
      }
      return sb.ToString();
  }
  public static string Swatches(IntPtr hwnd) {
    RECT wr;
    if (!GetWindowRect(hwnd, out wr)) return "";
    int winW = wr.Right - wr.Left;
    int winH = wr.Bottom - wr.Top;
    if (winW < 40 || winH < 40) return "";
    using (var bmp = new Bitmap(winW, winH, PixelFormat.Format24bppRgb)) {
      bool printed = false;
      using (var g = Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc();
        printed = PrintWindow(hwnd, hdc, 2);
        g.ReleaseHdc(hdc);
        string found = printed ? ReadSwatches(bmp, wr) : "";
        if (found.Length > 0) return found;
        g.CopyFromScreen(wr.Left, wr.Top, 0, 0, new Size(winW, winH), CopyPixelOperation.SourceCopy);
      }
      return ReadSwatches(bmp, wr);
    }
  }
  public static int Ink(IntPtr hwnd) {
    RECT wr;
    if (!GetWindowRect(hwnd, out wr)) return 0;
    int winW = wr.Right - wr.Left;
    int winH = wr.Bottom - wr.Top;
    if (winW < 40 || winH < 40) return 0;
    using (var bmp = new Bitmap(winW, winH, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc();
        bool printed = PrintWindow(hwnd, hdc, 2);
        g.ReleaseHdc(hdc);
        if (!printed) return 0;
      }
      var bits = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
      int stride = bits.Stride;
      byte[] buf = new byte[Math.Abs(stride) * bmp.Height];
      System.Runtime.InteropServices.Marshal.Copy(bits.Scan0, buf, 0, buf.Length);
      bmp.UnlockBits(bits);
      int colored = 0;
      for (int y = 0; y < bmp.Height; y += 2) {
        int row = y * stride;
        for (int x = 0; x < bmp.Width; x += 2) {
          int i = row + x * 3;
          if (i < 0 || i + 2 >= buf.Length) continue;
          if (buf[i] < 240 || buf[i+1] < 240 || buf[i+2] < 240) colored++;
        }
      }
      return colored;
    }
  }
}
"@

$client = New-Object RimvioPaintUi+RECT
[RimvioPaintUi]::GetClientRect($hwnd, [ref]$client) | Out-Null
$origin = New-Object RimvioPaintUi+POINT
$origin.X = 0
$origin.Y = 0
[RimvioPaintUi]::ClientToScreen($hwnd, [ref]$origin) | Out-Null
function Focus-Paint([IntPtr]$target) {
  # Keep the window topmost for the whole stroke pass so the pointer
  # lands on Paint even when another app still owns the foreground lock.
  [RimvioPaintUi]::ShowWindow($target, 9) | Out-Null
  [RimvioPaintUi]::SetWindowPos($target, [IntPtr](-1), 200, 60, 980, 740, 0x0040) | Out-Null
  $fgNow = [RimvioPaintUi]::GetForegroundWindow()
  $foreThread = [RimvioPaintUi]::GetWindowThreadProcessId($fgNow, [IntPtr]::Zero)
  $myThread = [RimvioPaintUi]::GetCurrentThreadId()
  if ($foreThread -ne 0 -and $foreThread -ne $myThread) {
    [RimvioPaintUi]::AttachThreadInput($myThread, $foreThread, $true) | Out-Null
  }
  [RimvioPaintUi]::BringWindowToTop($target) | Out-Null
  [RimvioPaintUi]::SetForegroundWindow($target) | Out-Null
  if ($foreThread -ne 0 -and $foreThread -ne $myThread) {
    [RimvioPaintUi]::AttachThreadInput($myThread, $foreThread, $false) | Out-Null
  }
}
Focus-Paint $hwnd
Start-Sleep -Milliseconds 300
$seen = [RimvioScreen]::Perceive($hwnd)
$parts = $seen.Split(",")
if ($parts[0] -eq "none") {
  Write-Output ("FAIL:canvas_not_seen screen=" + $parts[1] + "x" + $parts[2])
  exit 3
}
$inset = 16
$left = [int]$parts[0] + $inset
$top = [int]$parts[1] + $inset
$right = [int]$parts[2] - $inset
$bottom = [int]$parts[3] - $inset
if ($right -lt $left + 60 -or $bottom -lt $top + 60) {
  Write-Output "FAIL:paint_canvas_too_small"
  exit 3
}
function NX([double]$n) { return [int]($left + ($right - $left) * $n) }
function NY([double]$n) { return [int]($top + ($bottom - $top) * $n) }

$coverX = [int](($left + $right) / 2)
$coverY = [int](($top + $bottom) / 2)
if (-not [RimvioScreen]::Covers($coverX, $coverY, [uint32]$TargetPid)) {
  Focus-Paint $hwnd
  Start-Sleep -Milliseconds 300
}
if (-not [RimvioScreen]::Covers($coverX, $coverY, [uint32]$TargetPid)) {
  [RimvioPaintUi]::SetWindowPos($hwnd, [IntPtr](-2), 200, 60, 980, 740, 0x0040) | Out-Null
  Write-Output "FAIL:paint_not_foreground"
  exit 4
}

if (-not $StrokePlan) {
  Write-Output "FAIL:no_reference"
  exit 5
}
$swatchLine = ""
for ($swatchTry = 0; $swatchTry -lt 4; $swatchTry++) {
  $swatchLine = [RimvioScreen]::Swatches($hwnd)
  if ($swatchLine) { break }
  Focus-Paint $hwnd
  Start-Sleep -Milliseconds 400
}
$swatchMap = @{}
foreach ($pair in ($swatchLine -split ';')) {
  if ($pair -match '^(\\d)=(\\d+),(\\d+)$') {
    $swatchMap[$Matches[1]] = @([int]$Matches[2], [int]$Matches[3])
  }
}
function Use-Ink([string]$code) {
  if (-not $swatchMap.ContainsKey($code)) {
    Write-Output ("FAIL:color_not_selected code=" + $code + " swatches=" + $swatchMap.Count)
    exit 7
  }
  $pt = $swatchMap[$code]
  Click-At ([int]$pt[0]) ([int]$pt[1])
}
$ink = ''
[RimvioPaintUi]::timeBeginPeriod(1) | Out-Null
try {
  foreach ($seg in $StrokePlan.Split(";")) {
    if (-not $seg) { continue }
    $code = '1'
    $body = $seg
    if ($seg -match '^([1-6]):(.+)$') { $code = $Matches[1]; $body = $Matches[2] }
    if ($code -ne $ink) { Use-Ink $code; $ink = $code }
    $n = $body.Split(",")
    Stroke (NX ([double]$n[0])) (NY ([double]$n[1])) (NX ([double]$n[2])) (NY ([double]$n[3]))
  }
} finally {
  [RimvioPaintUi]::timeEndPeriod(1) | Out-Null
  [RimvioPaintUi]::SetWindowPos($hwnd, [IntPtr](-2), 200, 60, 980, 740, 0x0040) | Out-Null
}

# Count ink in the Paint window itself. A white file after Ctrl+S means the
# key went to whichever app was foreground, not that the pointer missed.
$seenInk = [RimvioScreen]::Ink($hwnd)
if ($seenInk -lt 400) {
  Write-Output ("FAIL:canvas_still_blank ink=" + $seenInk)
  exit 6
}
Add-Type -AssemblyName System.Windows.Forms
$saved = $false
for ($try = 0; $try -lt 6; $try++) {
  Focus-Paint $hwnd
  Start-Sleep -Milliseconds 120
  $fg = [RimvioPaintUi]::GetForegroundWindow()
  $fgPid = 0
  [RimvioScreen]::GetWindowThreadProcessId($fg, [ref]$fgPid) | Out-Null
  if ($fgPid -eq $TargetPid) {
    [System.Windows.Forms.SendKeys]::SendWait('^s')
    Start-Sleep -Milliseconds 700
    $saved = $true
    break
  }
}
if (-not $saved) {
  Write-Output ("FAIL:paint_save_not_foreground ink=" + $seenInk)
  exit 4
}

Write-Output ("OK:drawn subject=" + $SubjectCode + " color=" + $ColorCode + " pid=" + $TargetPid + " screen=" + $parts[4] + "x" + $parts[5] + " paper=" + $left + "," + $top + "," + $right + "," + $bottom + " swatches=" + $swatchMap.Count)
exit 0
`;
}

function defaultRunPowerShell(scriptPath: string): Promise<{ ok: boolean; detail: string; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
      { windowsHide: true, shell: false },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve({ ok: false, detail: "powershell timeout 180s", stdout });
    }, 180_000);
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, detail: err.message, stdout });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && /OK:drawn/.test(stdout)) {
        resolve({ ok: true, detail: "ui strokes sent", stdout });
      } else {
        resolve({
          ok: false,
          detail: stderr.trim() || stdout.trim() || `exit ${code ?? "?"}`,
          stdout,
        });
      }
    });
  });
}

/**
 * After mspaint is open, send allowlisted mouse strokes to draw subject.
 * Does not claim pixel-perfect art — Verification checks artifact separately.
 */
export async function interactDrawInPaint(
  input: {
    subject: string;
    color: PaintColor;
    /** Directory for the fixed script file */
    workDir: string;
    savePath: string;
    /** Process we opened. Required on the live path so another Paint is not used. */
    targetPid?: number;
    strokePlan?: string;
  },
  deps: PaintUiInteractDeps = {},
): Promise<PaintUiInteractResult> {
  // Injected runPowerShell = unit-test seam (may run off win32). Live path is Windows-only.
  const run = deps.runPowerShell ?? defaultRunPowerShell;
  if (process.platform !== "win32" && !deps.runPowerShell) {
    return {
      ok: false,
      status: "unsupported_platform",
      message: "Paint UI Interact는 Windows에서만 지원됩니다.",
      uiInteracted: false,
      scriptPath: null,
    };
  }

  const scriptPath = path.join(input.workDir, "rimvio-paint-ui-interact.ps1");
  const script = buildPaintDrawScript({
    subject: input.subject,
    color: input.color,
    savePath: input.savePath,
    targetPid: input.targetPid ?? 0,
    strokePlan: input.strokePlan ?? "",
  });
  // Windows PowerShell 5.1 reads UTF-8 only when a BOM is present. Without it,
  // Korean window titles break the script before Find-PaintWindow runs.
  await writeFile(scriptPath, `\uFEFF${script}`, "utf8");

  const result = await run(scriptPath);
  if (!result.ok) {
    const detail = result.detail;
    const strokesAttempted = /canvas_still_blank|paint_save_not_foreground|OK:drawn/.test(detail);
    return {
      ok: false,
      status: "failed",
      message: `Paint UI Interact 실패: ${detail}`,
      uiInteracted: strokesAttempted,
      scriptPath,
    };
  }
  const seen = result.stdout.match(/screen=(\d+x\d+)\s+paper=(\d+,\d+,\d+,\d+)(?:\s+swatches=(\d+))?/);
  const swatchNote = seen?.[3] ? `팔레트 ${seen[3]}색을 눌러 칠했습니다.` : "팔레트 색을 찾지 못해 현재 색으로 칠했습니다.";
  return {
    ok: true,
    status: "drawn",
    message: seen
      ? `화면 ${seen[1]}을 보고 하얀 도화지(${seen[2]}) 안에서 마우스로 칠했습니다. ${swatchNote}`
      : "Paint 창에 마우스로 칠했습니다.",
    perception: seen ? `screen ${seen[1]} paper ${seen[2]}` : undefined,
    uiInteracted: true,
    scriptPath,
  };
}

export async function readFileWhenUnlocked(imagePath: string): Promise<Buffer> {
  const { readFile } = await import("node:fs/promises");
  let last: unknown;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      return await readFile(imagePath);
    } catch (error) {
      last = error;
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EBUSY" && code !== "EPERM" && code !== "EACCES") throw error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw last;
}

/** Verify BMP exists and contains non-background colored pixels (24-bit). */
export async function verifyPaintBmpArtifact(
  imagePath: string,
): Promise<{ ok: boolean; detail: string; bytes: number; coloredPixels: number }> {
  try {
    await access(imagePath, fsConstants.F_OK);
  } catch {
    return { ok: false, detail: "artifact missing", bytes: 0, coloredPixels: 0 };
  }
  const buf = await readFileWhenUnlocked(imagePath);
  if (buf.byteLength < 54 || buf.toString("ascii", 0, 2) !== "BM") {
    return { ok: false, detail: "not a BMP", bytes: buf.byteLength, coloredPixels: 0 };
  }
  let colored = 0;
  for (let i = 54; i + 2 < buf.byteLength; i += 3) {
    const b = buf[i]!;
    const g = buf[i + 1]!;
    const r = buf[i + 2]!;
    // White paper is empty. Black pencil counts as ink.
    if (!(r > 240 && g > 240 && b > 240)) {
      colored += 1;
    }
  }
  if (colored < 30) {
    return { ok: false, detail: `too few colored pixels (${colored})`, bytes: buf.byteLength, colored };
  }
  return { ok: true, detail: `bmp ok colored=${colored}`, bytes: buf.byteLength, coloredPixels: colored };
}

export type PaintRegionSpec = {
  id: string;
  color: "red" | "blue" | "yellow" | "black" | "orange" | "dark_red";
  box: { x0: number; y0: number; x1: number; y1: number };
};

export type PaintRegionVerdict = "passed" | "failed" | "not_verified";

function classifyPaintPixel(r: number, g: number, b: number): PaintRegionSpec["color"] | "white" | "other" {
  if (r > 240 && g > 240 && b > 240) return "white";
  if (r > 180 && g > 160 && b < 140) return "yellow";
  if (r > 150 && r > g + 40 && r > b + 40 && g < 120) return "red";
  if (b > 140 && b > r + 25 && b > g) return "blue";
  if (r > 180 && g > 80 && g < 180 && b < 80) return "orange";
  if (r < 50 && g < 50 && b < 50) return "black";
  if (r > 90 && r < 190 && g < 80 && b < 80) return "dark_red";
  return "other";
}

/** Read a 24-bit BMP and check expected colors inside normalized top-down boxes. */
export function verifyPaintRegionColors(
  buf: Buffer,
  regions: PaintRegionSpec[],
): {
  passed: boolean;
  inkPixelCount: number;
  width: number;
  height: number;
  counts: Record<string, number>;
  regions: Record<string, PaintRegionVerdict>;
} {
  const failed = {
    passed: false,
    inkPixelCount: 0,
    width: 0,
    height: 0,
    counts: {},
    regions: Object.fromEntries(regions.map((region) => [region.id, "not_verified" as const])),
  };
  if (buf.byteLength < 54 || buf.toString("ascii", 0, 2) !== "BM") return failed;
  const pixelOffset = buf.readUInt32LE(10);
  const width = buf.readInt32LE(18);
  const height = buf.readInt32LE(22);
  if (width < 8 || height < 8) return failed;
  const absH = Math.abs(height);
  const bottomUp = height > 0;
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const counts: Record<string, number> = {};
  let inkPixelCount = 0;
  const regionHits: Record<string, number> = {};
  for (const region of regions) regionHits[region.id] = 0;
  for (let fileY = 0; fileY < absH; fileY++) {
    const normY = bottomUp ? 1 - (fileY + 0.5) / absH : (fileY + 0.5) / absH;
    for (let x = 0; x < width; x++) {
      const offset = pixelOffset + fileY * rowSize + x * 3;
      if (offset + 2 >= buf.length) continue;
      const b = buf[offset]!;
      const g = buf[offset + 1]!;
      const r = buf[offset + 2]!;
      const kind = classifyPaintPixel(r, g, b);
      if (kind !== "white") inkPixelCount += 1;
      if (kind !== "white" && kind !== "other") counts[kind] = (counts[kind] ?? 0) + 1;
      const normX = (x + 0.5) / width;
      for (const region of regions) {
        const box = region.box;
        if (normX < box.x0 || normX > box.x1 || normY < box.y0 || normY > box.y1) continue;
        if (kind === region.color) regionHits[region.id] = (regionHits[region.id] ?? 0) + 1;
      }
    }
  }
  const verdicts: Record<string, PaintRegionVerdict> = {};
  let passed = regions.length > 0;
  for (const region of regions) {
    const hits = regionHits[region.id] ?? 0;
    const verdict: PaintRegionVerdict = hits >= 8 ? "passed" : "failed";
    verdicts[region.id] = verdict;
    if (verdict !== "passed") passed = false;
  }
  return { passed, inkPixelCount, width, height: absH, counts, regions: verdicts };
}

export function paintUiWorkDir(base: string): string {
  return path.join(base, "ui-interact");
}

export function defaultPaintSavePath(workDir: string, subject: PaintSubject, color: PaintColor): string {
  return path.join(workDir, `rimvio-paint-ui-${subject}-${color}-${Date.now()}.bmp`);
}

/** Exported for tests — temp dir helper */
export function paintUiTempRoot(): string {
  return path.join(os.tmpdir(), "rimvio-paint-ui");
}
