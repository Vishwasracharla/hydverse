# Putting HYDverse online

For whoever runs the server. Nothing here has been done on a public server yet. The same setup passed a full rehearsal inside Docker on one laptop.

## What you need

- One Linux server near the players, with 2 processor cores, 2 GB of memory and Docker. Its public IPv4 address must be on the machine itself, as on DigitalOcean. Providers that map a public address onto a private one, as AWS does, are untested here and the voice relay may not work.
- A domain name with an A record pointing to that address.
- These ports open to everyone:

| Port | For |
|---|---|
| 80 and 443, TCP | The site and its certificate |
| 2568, UDP and TCP | Voice |
| 3478, UDP and TCP | Voice relay, for players whose network blocks a direct connection |

Keep SSH open to yourself only. Docker opens port 3478 itself, even if ufw says it is closed.

## First release

On your computer, from a clean commit with the map built:

```sh
deploy/build.sh                                   # prints the release name, such as a1b2c3d
pnpm rehearse a1b2c3d                             # plays it in a private network here
docker save hydverse:a1b2c3d | gzip | ssh you@server 'gunzip | docker load'
scp -r deploy you@server:hydverse
```

On the server, in the `hydverse` folder:

```sh
cp settings.example .env && chmod 600 .env        # then fill in all four values
docker compose up -d
curl -s https://your-domain/health                # should show ok, your release and voice true
```

Then have two people on different networks join and talk before inviting anyone else.

## Update or roll back

Page, server and map travel together in one release, so they always match. Change `RELEASE` in `.env` to the new or older release and run `docker compose up -d game`. Players get a 20 second warning, then the rooms close. They need a new invite. Keep the previous release on the server until the new one has been played.

## Look after it

- Rooms, players, step time and traffic: `docker compose exec game node -e "fetch('http://127.0.0.1:2567/stats').then((r) => r.text()).then(console.log)"`. This is not reachable from outside.
- Faults, including browser crashes: `docker compose logs game`. Names, codes, audio and positions are left out.
- Player reports: `docker compose exec game sh -c 'cat /reports/*'`. These hold names, so delete them once handled.
- Limits: 3 rooms and 20 players. That is the most that has been load tested. Test higher before raising `MAX_ROOMS` or `MAX_PLAYERS`.
- Stop everything: `docker compose down`. Adding `-v` also deletes reports and certificates.

## Before strangers are invited

- Read `/privacy.html` and add a way to contact you.
- Review the OpenStreetMap licence terms for sharing the compiled map.
- Check that two people on different networks can block each other.

## Known limits

- The relay does not use port 443, so very strict office or school networks may still block voice. Driving would work.
- Rooms live in memory and end when the server restarts.

## Cost

Prices were read on 26 December 2026 from [DigitalOcean's price list](https://www.digitalocean.com/pricing/droplets). The page does not say whether Bangalore costs the same.

| Item | Monthly |
|---|---|
| 2 cores, 2 GiB, 3,000 GiB of traffic | $18 |
| Domain name | Depends on the name |

Measured traffic is about 40 MB an hour per player for driving, plus up to 33 MB an hour for voice. Twenty players for 40 hours a month would use about 60 GB, well inside the allowance. All 20 used about 15% of one laptop core. A rented core may be slower, so measure again on the server.
