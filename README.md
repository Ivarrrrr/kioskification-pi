# kiosk-rpi

En Raspberry Pi som booter rett inn i kiosk-modus og viser en hvilken som
helst nettside fullskjerm - en "infoskjerm" du kan peke på hva du vil uten å
måtte flashe om eller SSH-e inn hver gang. Alt styres fra selve skjermen med
et tastatur, ingen mus nødvendig.

## Slik oppfører den seg

Hver gang Pi-en (eller bare bakgrunnstjenesten) starter, booter den **alltid**
inn i en meny:

- Et **URL-felt** - skriv inn adressen du vil vise.
- En **liste over de 10 sist brukte URL-ene**, med oppdateringsraten som ble
  brukt for hver av dem.
- En **velger for oppdateringsrate**: 10 sek / 30 sek / 1 min / 5 min / 30 min
  (standard: 1 min).
- Alt betjenes med tastatur alene: `Tab`/`Shift+Tab` flytter mellom feltene,
  piltaster flytter i lista og i nedtrekksmenyen, `Enter` starter visningen.

Hvis ingen gjør noe på **60 sekunder**, går den automatisk videre og viser
**den sist brukte URL-en** (med sin lagrede oppdateringsrate) - menyen er
altså aldri i veien hvis ingen er der til å betjene den.

Når en side vises, lastes den på nytt automatisk med valgt intervall. For å
endre URL igjen senere - uten å dra ut strømmen - se **hotkey** lenger ned:
et tastetrykk (standard `F2`) tar deg rett tilbake til menyen, uansett hva
som vises på skjermen akkurat da.

## Prøv det på Mac'en først

Ingen Pi nødvendig - dette er bare en vanlig nettside:

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt

python3 app.py
```

Åpne <http://localhost:8080> i en vanlig nettleser. Prøv:

- Skriv inn en URL og trykk `Enter`.
- Last siden på nytt (`Cmd+R`) - du havner fortsatt i visningsmodus fordi
  historikken ligger i `state/history.json` på disk, men selve
  "config/display"-tilstanden (`MODE`) nullstilles bare når **Flask-
  prosessen** starter på nytt (tilsvarer en reboot på selve Pi-en).
- Start `app.py` på nytt (Ctrl+C, kjør igjen) - nå havner du tilbake i
  menyen, akkurat som ved en reboot.
- Simuler hotkeyen uten noe fysisk tastatur-opplegg:
  ```bash
  curl -s -X POST -H "Content-Type: application/json" \
    -d '{"mode":"config"}' http://localhost:8080/api/mode
  ```

Historikkfila havner i `./state/history.json` relativt til hvor du kjørte
kommandoen fra (sett miljøvariabelen `KIOSK_STATE_DIR` for å endre dette).

## Eksempel: kegger-skjermen

Et konkret eksempel på en URL å legge inn: Kegger-visningen
(`/kegger/display/<sted>?refresh=1`, se det prosjektet) har allerede sin
egen innebygde auto-oppdatering via `?refresh=1`. Det er helt greit å la
begge virke samtidig - kiosk-rpi sin egen oppdatering laster bare siden på
nytt fra bunnen av med jevne mellomrom, det kolliderer ikke med sidens egen
`refresh`-logikk. Vil du unngå dobbel oppdatering, sett kiosk-rpi sin rate
til f.eks. 5 eller 30 min og la kegger-siden ta seg av resten selv.

## Oppsett på Raspberry Pi

### 1. Flash OS

Bruk **Raspberry Pi Imager** til å flashe **Raspberry Pi OS (32-bit) Lite**.

> Målmaskinen her er en **Raspberry Pi 2 Model B v1.1** - en firekjerners
> Cortex-A7 på 900 MHz med 1 GB RAM og **ingen ARMv8-kjerner**, så den kan
> bare kjøre 32-bit Pi OS (ingen 64-bit-variant er et alternativ på denne
> maskinen). Velg **Lite**-varianten (uten skrivebord) - den sparer verdifull
> RAM som ellers ville gått til et skrivebordsmiljø du uansett ikke trenger,
> siden Chromium kjører alene via `xinit`. Se også **"Ytelse på Raspberry Pi
> 2"** lenger ned - Chromium er en tung nettleser for denne maskinvaren.

I avanserte innstillinger (tannhjul-ikonet / `Ctrl+Shift+X`) kan du sette opp
hostname, brukernavn/passord, Wi-Fi og aktivere SSH på forhånd.

> **Wayland vs. X11**: Raspberry Pi OS (Bookworm) bruker Wayland/labwc som
> standard skrivebordsmiljø. `start-kiosk-browser.sh` i dette prosjektet
> bruker X11 (`xinit`) fordi det er det enkleste å kjøre helt uten
> skrivebordsmiljø. Kjør `sudo raspi-config` -> *Advanced Options* ->
> *Wayland* -> velg **X11** før du setter opp tjenestene under. (Vil du
> heller kjøre på labwc/Wayland må `start-kiosk-browser.sh` tilpasses
> labwc sin egen autostart-mekanisme i stedet.)

### 2. Installer avhengigheter

```bash
sudo apt update
sudo apt install -y python3-venv xinit chromium-browser actkbd curl
```

(På noen Pi OS-versjoner heter pakken bare `chromium` - skriptet prøver
begge navnene selv, så det trengs ikke endres manuelt.)

### 3. Lag en dedikert bruker

Som i de andre rpi-prosjektene: en egen, lav-privilegert bruker dedikert
til kiosken, i stedet for å kjøre som `pi`.

```bash
sudo useradd -m -G video,input,tty -s /bin/bash kiosk
```

### 4. Kopier filene over

Først fra Mac'en din **til** Pi-en - kjør dette **på Mac'en**, fra mappen rett
over `kiosk-rpi/` (f.eks. `~/Claude/projects/`). Dette legger hele
prosjektmappen i hjemmemappen til brukeren du SSH-er inn som (f.eks.
`kioskpi`), ikke i `/opt` ennå:

```bash
rsync -av --exclude venv --exclude state --exclude __pycache__ \
  kiosk-rpi/ kioskpi@10.5.5.185:~/kiosk-rpi/
```

(Bruk samme bruker/IP som du SSH-er inn med. `rsync` er fint å kjøre på nytt
senere også - den kopierer bare det som er endret, så det er en grei måte å
oppdatere filene på Pi-en etter hvert som dere gjør endringer på Mac'en.
`scp -r kiosk-rpi kioskpi@10.5.5.185:~/` virker like greit for en
engangskopiering, uten den fordelen.)

Deretter, **på selve Pi-en** (via SSH), flytt filene fra hjemmemappen og over
i `/opt` der tjenesten faktisk skal kjøre fra, og sett opp Python-miljøet:

```bash
sudo mkdir -p /opt/kiosk-rpi
sudo cp -r ~/kiosk-rpi/app.py ~/kiosk-rpi/templates ~/kiosk-rpi/static ~/kiosk-rpi/requirements.txt /opt/kiosk-rpi/
sudo cp ~/kiosk-rpi/start-kiosk-browser.sh /opt/kiosk-rpi/
sudo chmod +x /opt/kiosk-rpi/start-kiosk-browser.sh
sudo chown -R kiosk:kiosk /opt/kiosk-rpi

sudo python3 -m venv /opt/kiosk-rpi/venv
sudo /opt/kiosk-rpi/venv/bin/pip install -r /opt/kiosk-rpi/requirements.txt
```

### 5. systemd-tjenester

Fortsatt på Pi-en:

```bash
sudo cp ~/kiosk-rpi/kiosk-app.service ~/kiosk-rpi/kiosk-browser.service ~/kiosk-rpi/kiosk-hotkey.service /etc/systemd/system/
sudo cp ~/kiosk-rpi/actkbd.conf /opt/kiosk-rpi/actkbd.conf   # stien tjenesten peker på

sudo systemctl daemon-reload
sudo systemctl enable --now kiosk-app.service
sudo systemctl enable --now kiosk-browser.service
sudo systemctl enable --now kiosk-hotkey.service
```

`kiosk-app.service` må starte før `kiosk-browser.service` (backend må svare
før nettleseren spør om siden) - det er allerede satt opp via
`After=`/`Requires=` i service-filene.

Siden `kiosk-browser.service` tar over `tty1` fullt og helt (ingen
innlogging, ingen musepeker), må du bruke tastaturet eller SSH for å gjøre
endringer senere - se `journalctl -u kiosk-app -f` /
`journalctl -u kiosk-browser -f` for feilsøking.

### 6. Hotkey (gå tilbake til menyen)

`actkbd.conf` binder `F2` til å poste `{"mode":"config"}` til
`/api/mode`, som tar kiosken rett tilbake til menyen uansett hva som vises.
Koble til et vanlig USB- eller Bluetooth-tastatur på stedet, trykk `F2`, og
du er tilbake i menyen for å velge en annen URL. Endre `KEY_F2` i
`actkbd.conf` hvis du heller vil bruke en annen tast (`actkbd -s` lar deg
trykke en tast og se navnet den rapporteres som).

## Ytelse på Raspberry Pi 2

En Pi 2 B v1.1 (900 MHz quad-core Cortex-A7, 1 GB RAM) er på den svake enden
av det Chromium realistisk kjører greit på - dette er ikke en Pi 3/4/5.
`start-kiosk-browser.sh` har allerede en god del flagg som bare finnes for å
spare RAM/CPU (`--disable-dev-shm-usage`, `--disk-cache-size=1`,
`--disable-extensions`, `--disable-sync`, `--disable-background-networking`,
`--js-flags="--max-old-space-size=160"` osv.) - i tillegg bør du:

- **Bruk Lite-varianten av Pi OS** (se over) - hvert MB RAM som ikke går til
  et skrivebordsmiljø du ikke bruker er et MB mer til Chromium.
- **Sett av litt swap**, så Chromium ikke rett og slett krasjer (OOM) hvis
  siden du viser er litt tyngre enn forventet:
  ```bash
  sudo dphys-swapfile swapoff
  sudo sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=512/' /etc/dphys-swapfile
  sudo dphys-swapfile setup
  sudo dphys-swapfile swapon
  ```
  (Swap gjør ting tregere enn RAM, men unngår at hele kiosken rett og slett
  dør hvis minnet blir fullt et øyeblikk - en SD-kortvennlig 512 MB er nok
  her, ikke mer.)
- **Sett GPU-minnet litt opp** via `sudo raspi-config` -> *Performance* ->
  *GPU Memory* -> f.eks. `128` - gir Chromium mer å jobbe med for
  videoavkoding/kompositering på VideoCore IV-GPU-en.
- **Hold oppdateringsraten fornuftig** - 10 sek er fristende å bruke overalt,
  men hver "oppdatering" er et helt nytt sidelastet fra bunnen av, noe en Pi
  2 merker fortere enn en nyere Pi. Start med `1 min` (standard) og gå ned
  bare hvis du faktisk trenger det.
- **Hvis Chromium fortsatt føles for tregt**: for enkle, stort sett statiske
  sider (som kegger-visningen) er en langt lettere nettleser som
  `epiphany-browser` (GNOME Web / WebKitGTK) eller `cog` (WPE WebKit, laget
  nettopp for denne typen innebygde skjermer) verdt å prøve i stedet for
  Chromium - begge bruker en brøkdel av RAM-en. Det ville kreve å bytte ut
  `start-kiosk-browser.sh` sin `chromium`-kommando med den aktuelle
  nettleserens eget kiosk-/fullskjerm-flagg; selve Flask-backenden
  (`app.py`) trenger ingen endring, siden den bare serverer en vanlig
  nettside uansett hvilken nettleser som viser den.

## Begrensninger

- **Innrammings-sperrer (`X-Frame-Options` / CSP `frame-ancestors`)**:
  skjermen vises inni en `<iframe>`, så en ekstern side som eksplisitt
  nekter å bli rammet inn (typisk for innloggingssider og en del offentlige
  nettsteder) vil ikke vises - du får en tom/blokkert iframe i stedet for
  siden. Interne sider man selv kontrollerer (som kegger-visningen) har
  normalt ikke dette problemet.
- Oppdateringen skjer ved å laste `iframe`-en på nytt fra bunnen av (med en
  cache-buster lagt til URL-en) - det finnes ingen "skånsom" delvis
  oppdatering, siden det ville krevd tilgang til siden sitt eget
  JavaScript, som en kryssopprinnelses-iframe ikke gir.
- `MODE` (meny vs. visning) lagres kun i minnet, ikke på disk - det er med
  vilje, slik at kiosken alltid booter inn i menyen. Det betyr også at hvis
  **bare** `kiosk-browser.service` restarter (nettleseren krasjer, f.eks.)
  mens `kiosk-app.service` fortsatt kjører, hopper den rett tilbake til
  forrige visning i stedet for menyen - kun en full reboot (eller en
  restart av `kiosk-app.service` spesifikt) trigger en frisk tur gjennom
  menyen.
