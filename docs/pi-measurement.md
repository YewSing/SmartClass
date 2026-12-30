# Measuring the Raspberry Pi (NFR-13, NFR-14)

What we want: two numbers for the report.

| Requirement | What it measures | Target | Where it shows |
|---|---|---|---|
| NFR-14 | frames the Pi analyses per second | 5 or more | on the Pi, when you stop the client |
| NFR-13 | time from the server receiving a face to the attendance record being saved | 2 s or less for 95% | on the laptop, from `timing.csv` |

You need the laptop, the Pi with its camera, both on the same WiFi, and at least one person whose face is enrolled
in the class. Commands for the laptop are for **PowerShell**. Do the steps in order and check each "You should see".

## Part A: laptop, window 1 (the server)

**A1.** Open Docker Desktop and wait until it is running.

**A2.** Close any other window where the backend is running (press Ctrl+C in it). Then check that port 8000 is free:

```powershell
Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $_.OwningProcess }
```

You should see nothing. If it lists `python`, that is an old backend: stop it with its number from the `Id` column,
then check again.

```powershell
Stop-Process -Id <Id>
```

If it lists something other than `python`, don't stop it; find out what it is first.

**A3.** Go to the `backend` folder and start the server with timing on:

```powershell
cd "<path to SmartClass>\backend"
git checkout fyp2-loop
git pull
docker compose up -d
$env:DEVICE_TIMING_LOG = "timing.csv"
uvicorn app.main:app --host 0.0.0.0
```

You should see `Uvicorn running on http://0.0.0.0:8000`. Leave this window open.
`[Errno 10048]` means port 8000 is still in use: go back to A2.

## Part B: laptop, window 2 (copy the program to the Pi)

**B1.** Find the laptop's address:

```powershell
ipconfig
```

Under "Wireless LAN adapter Wi-Fi", write down the **IPv4 Address**, such as `192.168.1.23`. This is `LAPTOP_IP` below.

**B2.** Copy the program. `PI_USER` is the username you chose when you set up the Pi.

```powershell
cd "<path to SmartClass>\backend"
scp -r device_client PI_USER@raspberrypi.local:~/
```

It asks for the Pi's password (nothing shows while you type). If it says the host can't be found, use the Pi's own
address in place of `raspberrypi.local`. To get it, run `hostname -I` on the Pi with a screen and keyboard.

**B3.** Log in to the Pi. From here on, this window types on the Pi.

```powershell
ssh PI_USER@raspberrypi.local
```

## Part C: on the Pi

**C1.** Check that the Pi can reach the laptop:

```bash
curl http://LAPTOP_IP:8000/health
```

You should see a short reply straight away. If it hangs, Windows Firewall is blocking it: allow Python on private
networks, and check that the WiFi is set as a private network.

**C2.** Find the command you used last time. It has the device key and any `--rotate`:

```bash
history | grep device_client
```

No key there? Open another PowerShell window in `backend` on the laptop and make a new one (the old key stops working).
`CAM-TEST` is the camera of the test class; use your own room's device name if it is another room.

```powershell
python scripts/device_key.py CAM-TEST
```

**C3.** Start the camera program. Add your old `--rotate` at the end if you had one.

```bash
cd ~
DEVICE_KEY=YOUR_KEY SMARTCLASS_API_URL=http://LAPTOP_IP:8000 python3 -m device_client --camera 0 --fps 10
```

You should see `[device] waiting for an open session...`, or `session ... is open`.
`No module named cv2` or `httpx`: activate the virtual environment you used last time, or run
`sudo apt install python3-opencv python3-httpx`.

## Part D: measure

**D1.** In the lecturer app, make sure a session is open for the camera's room. The Pi shows `session ... is open`.

**D2.** For 2 to 3 minutes, have people walk up to the camera and look at it. The Pi prints a line per face, and
`recorded` when someone's attendance is saved. Each person is recorded once per session, so more people is better.

**D3.** Press **Ctrl+C** on the Pi. Copy the lines that start with `[timing]`.

**D4.** Type `exit` to leave the Pi. The window is back on the laptop, in `backend`:

```powershell
python scripts/device_timing.py timing.csv
```

Copy this output too.

## Doing it again

`timing.csv` keeps growing. For a fresh run, stop the server (Ctrl+C in window 1), rename or delete `timing.csv`, and
start again from A3. Afterwards, close window 1 so timing is off next time.
