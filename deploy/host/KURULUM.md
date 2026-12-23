# TabTab kurulumu (CEO için, adım adım)

> **Not (ADR-0008):** Bu belge macOS'a özgü **isteğe bağlı sertleştirmedir** (Colima, ayrı ajan kullanıcısı, `pf`, çapa dizinleri, ad kısıtlı CA). TabTab bunlar olmadan da çalışır: her Docker makinesinde `TABTAB_LOCAL=1 ./stack up` (bkz. `deploy/README.md`). Giriş parolayladır; "ilk passkey" adımları isteğe bağlı passkey içindir ve süper admin sihirbazın ilk adımında parolayla oluşturulur.

Spec: `spec-0001` §11.4, §11.5, §11.6, §20.8, görev T-12. Bu belge Colima, ad kısıtlı CA, `pf`, çapa, ayrı ajan kullanıcısı ve sınır kanıtını kurar. Betikleri **siz** çalıştırırsınız; geliştirici/ajan çalıştırmaz.

Her betikte: `--dry-run` (hiçbir şeyi değiştirmeden ne yapacağını yazar), çoğunda `--uninstall`/`--remove` (geri alma). Önce hep `--dry-run` ile bakın.

İşaretler: **[SUDO]** = yönetici parolası ister. **[CEO]** = kendi kullanıcınızda, sudo'suz. **[AJAN]** = `tabtab-agent` kullanıcısının kendi grafik oturumunda.

Kayıt (KA-24 kanıtı): her adımın komutunu ve çıktısını şuna ekleyin (en sonda şablon var):

```sh
REC=~/tabtab-deploy/kurulum-kaydi-$(date +%Y%m%d).txt
mkdir -p ~/tabtab-deploy && chmod 750 ~/tabtab-deploy && touch "$REC" && chmod 600 "$REC"
# her komut: KOMUT 2>&1 | tee -a "$REC"
```

Aşağıda `REPO` = bu deponun yolu (`~/tabtab`), `H` = `$REPO/deploy/host`.

---

## 0. Ön koşullar

```sh
brew install colima docker docker-compose age cosign openssl jq
colima version; docker --version; age --version; cosign version | head -3; /opt/homebrew/bin/openssl version
```
Beklenen: hepsi sürüm yazar; `openssl version` **OpenSSL 3.x ya da 4.x** der (macOS'un `LibreSSL`'i değil). Homebrew yolu Intel'de `/usr/local/opt/openssl@3/bin/openssl`; `OPENSSL=...` ortam değişkeniyle de verilebilir.
Geri alma: `brew uninstall <paket>`.

Karar notları (D-1..D-3) belgenin sonunda; kurulumdan önce D-1'i (telefon/LAN) cevaplayın.

## 1. Docker Desktop'ı kapat ve kaldır

Docker Desktop açıkken Colima soketi ve `/var/run/docker.sock` karışır; spec Docker Desktop'ın **olmamasını** ister (§11.4).

```sh
osascript -e 'quit app "Docker"' ; ls -l /var/run/docker.sock ; ls -d /Applications/Docker.app
```
Docker Desktop'ı Uygulamalar'dan silin (ya da `Docker > Troubleshoot > Uninstall`).
Beklenen: `ls: /var/run/docker.sock: No such file or directory` ve `/Applications/Docker.app` yok. Kalan `docker` komutu Homebrew'dan gelen istemcidir (`which docker` → `/opt/homebrew/bin/docker`); `/usr/local/bin/docker` Docker Desktop'a bağlı bir bağ ise silin.
Geri alma: Docker Desktop'ı yeniden kurmak bu kurulumu bozar; önermiyoruz.

## 2. [SUDO] Çapa dizinleri ve root görevleri (Colima'dan ÖNCE)

Colima'nın `mounts` listesindeki dizinler VM başlarken var olmalıdır; bu yüzden spec'in sırasından bu adım öne alındı (§11.5-9 → burada).

```sh
cd "$H"
sudo ./install-anchor.sh --ceo-user "$(id -un)" --dry-run
sudo ./install-anchor.sh --ceo-user "$(id -un)"
ls -lde /Library/TabTab/anchor-spool /Library/TabTab/anchors
sudo launchctl print system/local.tabtab.anchor | head -n 12
```
Beklenen: `anchor-spool` → `drwx------ ... root wheel` ve altında `0: user:<siz> allow search,add_file,readattr`; `anchors` → `drwxr-xr-x root wheel`; `launchctl print` içinde `state = not running` (tetiklenince çalışır) ve `watch paths`. `/Library/TabTab/ceo-user` içinde kullanıcı adınız.
Çalışma kanıtı (ilk olay çapasından sonra): `ls /Library/TabTab/anchors` → `YYYY-MM-DD.log`; `ls -lO` → `uappnd`; satırlar `seq hash at kind event_id received_at`. `REGRESSION` işareti görürseniz ya da bildirim gelirse: zincir geri sarılmış demektir (B-6), yedekten geri yüklediyseniz beklenen, değilse olay.
Geri alma: `sudo ./install-anchor.sh --uninstall` (görevleri kaldırır; çapa günlükleri **silinmez**, kanıttır).

## 3. [CEO] Colima'yı yapılandır ve başlat

```sh
cd "$H"
./apply-colima-config.sh --dry-run
./apply-colima-config.sh                  # telefon istiyorsanız: --lan-ip $(ipconfig getifaddr en0)   (bkz. D-1)
colima start --profile default
colima status
DOCKER_HOST=unix://$HOME/.colima/default/docker.sock docker ps
```
Beklenen: `colima is running using macOS Virtualization.Framework`, `runtime: docker`; `docker ps` başlık satırını yazar (boş liste).
Port sınaması (yalnız loopback dinlemeli; henüz yığın yok, 8443 boştur):
```sh
lsof -nP -iTCP -sTCP:LISTEN -a -u "$(id -u)" | grep -Ei 'ssh|lima|colima|virtualization'
```
Beklenen: görünen her satırda adres `127.0.0.1:` (ya da `[::1]:`); `*:` ya da `0.0.0.0:` **yok**. Varsa durdurun (`colima stop`) ve `lima-override.yaml` sürüm uyumunu denetleyin (T-12 notu: Colima sürümüne göre `portForwards` kural biçimi doğrulanmalıdır; bu belirsizlik T-13 kapısında kapanır).
Not: `colima.yaml` anahtar adları Colima 0.8+ içindir; `colima template` çıktısıyla karşılaştırın, farklıysa `colima.yaml`'ı düzeltip yeniden `apply-colima-config.sh` çalıştırın.
İzinler:
```sh
chmod 700 ~/.colima ~/.colima/default ~/.colima/_lima; stat -f '%Lp %N' ~/.colima ~/tabtab-deploy
```
Beklenen: `700 .../.colima`, `750 .../tabtab-deploy`. **Ev dizininizin kendi iznini değiştirmeyin.**
Geri alma: `colima stop; colima delete; ./apply-colima-config.sh --remove`.

## 4. [CEO] Ad kısıtlı CA üret

```sh
cd "$H/ca"
./make-intermediate-ca.sh --dry-run
./make-intermediate-ca.sh
./test-name-constraints.sh
```
Beklenen: iki SHA-256 parmak izi (kök, ara) ve bitiş tarihi (~1 yıl). Test çıktısı **dört satır GEÇTİ**:
`tabtab.home.arpa -> ok` ve `example.com -> red` (hem kök hem ara güven çapası için). Biri `KALDI` ise CA'yı **kullanmayın**.
Üretilenler: `~/tabtab-deploy/pki/{root,intermediate}.{crt,key}` (0700 dizin; anahtarlar 0600), `~/tabtab-ca-root.crt`, `~/tabtab-ca-intermediate.crt`. Parmak izlerini kayda yazın (telefonda karşılaştıracaksınız, B-10).
Caddy bu dizini salt okunur `/pki` olarak alır (`Caddyfile` `pki` bloğu, `compose.yaml`); dosyalar yoksa Caddy başlamaz, **ad kısıtsız varsayılan CA'ya düşmez**; `./stack up` da `pki/` yoksa başlamaz.
Geri alma: `rm -rf ~/tabtab-deploy/pki ~/tabtab-ca-*.crt` (sonra yeniden üret; telefonlar yeni kök ister).

## 5. [CEO] CA'yı güvenilir yap (yalnız CEO anahtar zinciri + telefon)

Ajan kullanıcısına **anahtar zinciri ile değil**, yalnız `NODE_EXTRA_CA_CERTS` dosyasıyla verilir (adım 11; §9.3-2, B-12).

```sh
security add-trusted-cert -r trustRoot -p ssl -k ~/Library/Keychains/login.keychain-db ~/tabtab-ca-root.crt
security dump-trust-settings | grep -A3 'TabTab' | head
```
(Bir onay penceresi açılır; parolanızı **o pencereye** yazın.) `-p ssl`: güven yalnız TLS için.
Telefon (iOS): `~/tabtab-ca-root.crt` dosyasını AirDrop ile gönderin → Ayarlar > "Profil indirildi" > Yükle → Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları > "TabTab Name-Constrained Root" tam güveni aç. Sertifika ayrıntısındaki SHA-256 parmak izi, adım 4'te yazdığınızla **birebir** aynı olmalı (B-10).
Beklenen: Mac'te `security verify-cert -c ~/tabtab-ca-root.crt -p ssl` → `...certificate verification successful`.
Geri alma: `security remove-trusted-cert ~/tabtab-ca-root.crt`; telefonda Ayarlar > Genel > VPN ve Aygıt Yönetimi > profili sil.

## 6. [SUDO] Ad çözümleme ve 443 yönlendirmesi

```sh
cd "$H"
sudo ./install-hosts.sh --dry-run && sudo ./install-hosts.sh
dscacheutil -q host -a name tabtab.home.arpa
sudo ./install-pf.sh --dry-run && sudo ./install-pf.sh        # LAN için: --lan-ip A.B.C.D (D-1)
sudo pfctl -a com.apple/250.TabTab -s nat
```
Beklenen: `ip_address: 127.0.0.1`; `pfctl` çıktısında `rdr pass on lo0 inet proto tcp from any to 127.0.0.1 port 443 -> 127.0.0.1 port 8443`.
`pf` yalnız yönlendirir: `/etc/pf.conf` değişmez (kurallar `com.apple/250.TabTab` alt çapasında; açılışta `local.tabtab.pf` launchd görevi yükler).
Ajan kullanıcısı için ayrı bir `pf` filtresi **kurulmaz**: ajan Claude Code'u çalıştırır ve internete çıkmalıdır; sınır dosya izinleri ve Docker soketidir (adım 13 ile kanıtlanır).
Geri alma: `sudo ./install-hosts.sh --remove`; `sudo ./install-pf.sh --uninstall`.

## 7. [CEO] Yedek alıcı anahtarı (`backup.pub`)

```sh
age-keygen -o ~/tabtab-backup.key && chmod 600 ~/tabtab-backup.key
age-keygen -y ~/tabtab-backup.key > "$REPO/deploy/backup.pub"
cp "$REPO/deploy/backup.pub" ~/tabtab-deploy/backup.pub
```
Beklenen: `backup.pub` tek satır, `age1...` ile başlar. `~/tabtab-backup.key` gizli anahtardır: **parola yöneticinize ve çevrimdışı bir yedeğe** koyun, sunucuya/ajana vermeyin. Kaybederseniz yedekler açılamaz. Yedekler veriyle AYNI diskte durur; 1.1.0 ve öncesinin yedeklerinde yüklenen dosyalar yoktur (güncellemeden sonra `./stack backup` ile `.full.age` alın). Geri yükleme: `./stack restore daily-YYYYMMDD.full.age --identity ~/tabtab-backup.key` (kayıp bildirirse `--accept-loss`; ayrıntı `docs/kilavuz/kurulum.md#geri-yukleme`). Linux'ta 0600 anahtar için uid 10001 gerekir: `deploy/README.md`.
Geri alma: `rm` ile silinir; yeni anahtar eski yedekleri açmaz.

## 8. [CEO] Yığını başlat (`./stack up`)

**Geliştirme modu yoktur.** `./stack up` her seferinde `cosign verify` çalıştırır; atlayan bayrak ya da ortam değişkeni yoktur ve eklenmeyecektir (§20.12, KA-26). "Yerel imaj kuralı" da yoktur: imzalı imaj yalnız GitHub'daki `release.yml` iş akışından çıkar. Spec'e uygun yol:

1. Bir önsürüm etiketi atın: `git tag v0.1.0-rc.1 && git push origin v0.1.0-rc.1` (**sizin yapacağınız zarf eylemi**; etiket korumalı, ajan atamaz).
2. GitHub > Actions > `release` işi `environment: release` onayı bekler: **siz onaylarsınız**. İş imajı derler, `cosign sign` ve doğrulama yapar.
3. İşin özetindeki `release.env` bloğunu kopyalayın:
   ```sh
   cp "$REPO/deploy/release.env.example" ~/tabtab-deploy/release.env && chmod 600 ~/tabtab-deploy/release.env
   # TABTAB_REPO, TABTAB_IMAGE (@sha256:...), TABTAB_VERSION, TABTAB_COMMIT değerlerini iş özetinden yazın
   ```
   `-rc.N` gibi önsürüm ekleri `./stack` kimlik deseninde kabul edilir.
4. İmaj özelse (GHCR): Colima docker yapılandırmasında salt okur çekme belirteci: `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock docker login ghcr.io` (belirteci komuta değil, istemde yazın).
5. Dağıtım kopyasını yenileyin ve başlatın:
   ```sh
   cd "$H" && ./apply-colima-config.sh        # compose.yaml/Caddyfile/stack'i ~/tabtab-deploy'a kopyalar (VM durmuş olmalı: colima stop → apply → colima start)
   cd ~/tabtab-deploy && ./stack up
   ./stack status
   curl --cacert ~/tabtab-ca-root.crt https://tabtab.home.arpa/healthz
   ```
Beklenen: `stack: imza doğrulandı`, `./stack status` iki servis `healthy`/`running`, `curl` → `ok`.

6. **Ağ adresi doğrulaması (N-3)** [CEO]: `TABTAB_TRUSTED_PROXY=172.30.0.2/32` yalnız Caddy'nin gerçek adresi 172.30.0.2 ise doğrudur. Compose bunu sabitler (`ipv4_address`), yine de her kurulumda ve her güncellemeden sonra gözle doğrulayın:
   ```sh
   export DOCKER_HOST=unix://$HOME/.colima/default/docker.sock
   docker network inspect tabtab_tabtab-net --format '{{range .Containers}}{{.Name}} {{.IPv4Address}}{{"\n"}}{{end}}{{(index .IPAM.Config 0).Subnet}} gw={{(index .IPAM.Config 0).Gateway}}'
   ```
   Beklenen: `tabtab-caddy-1 172.30.0.2/24`, `tabtab-tabtab-1 172.30.0.3/24`, `172.30.0.0/24 gw=172.30.0.1`. Adres farklıysa (ör. ağ elle yeniden oluşturulduysa) `./stack down`, `docker network rm tabtab_tabtab-net`, `./stack up`. Adres uyuşmazken uygulama kaynak IP'yi yanlış çözer (XFF güveni boşa çıkar); sessizce çalışmaya bırakmayın.
7. **Port yayını doğrulaması (N-1)** [CEO]: konuk 443/444 yalnız VM loopback'inde olmalı:
   ```sh
   docker ps --format '{{.Names}} {{.Ports}}' | grep caddy      # beklenen: 127.0.0.1:443->443/tcp, 127.0.0.1:444->444/tcp (0.0.0.0 görünmemeli)
   curl --cacert ~/tabtab-ca-root.crt https://tabtab.home.arpa/healthz   # ana makineden hâlâ ok (Lima guestIP 127.0.0.1 kuralı çalışıyor)
   ./stack logs caddy | grep -m3 remote_ip                        # kaynak adresi 127.0.0.1 / 172.30.0.1 / 192.168.5.2'den biri olmalı (Caddyfile @mcp_ext listesi)
   ```
   Ajan oturumunda `/mcp` Bearer'sız 401 dönmüyor da 403 dönüyorsa Caddy kaynağı listede olmayan bir adresten görüyordur: `remote_ip` değerini loglardan okuyup `Caddyfile` listesine ekleyin (yalnız VM/ağ geçidi adresleri; LAN adresi ASLA).
   LAN denemesi (telefon istiyorsanız `--lan-ip` ile; 8443 yayını varsa 403, yoksa bağlantı reddi): `~/tabtab-deploy/verify-boundary.sh --lan-check --lan-ip $(ipconfig getifaddr en0)` → çıkış 0.
Uygulama geliştirme (imza olmadan çalıştırma): sunucuyu bu yığının **dışında** (`npm run dev`, ayrı port) çalıştırın; bu yığın yalnız imzalı sürüm içindir.
Hata: `pki/ eksik` → adım 4; `imza doğrulanamadı` → release işi bitmemiş ya da `TABTAB_REPO` yanlış, başlatılmaz (doğru davranış).
Geri alma: `./stack down` (hacimler kalır).

## 9. [CEO] Sınır zamanlayıcısı (30 dk)

```sh
cd "$H"
./install-boundary-check.sh --dry-run && ./install-boundary-check.sh       # LAN yayını açtıysanız: --lan-ip A.B.C.D
launchctl print gui/$(id -u)/local.tabtab.boundary | head -n 8
```
Kendi oturumunuzda hemen sınayın: `~/tabtab-deploy/verify-boundary.sh --ceo`.
Beklenen: `GEÇTİ` satırları ve `== sonuç: 0 kontrol KALDI`, çıkış 0. **Dikkat:** bu oturumu Claude Code ile yönetiyorsanız `--ceo` `CEO UID'sinde ajan süreci` diye **KALIR**; kural tam olarak budur (V-3). Ajan işlerini adım 10'daki kullanıcıya taşıyın, sonra yeniden koşturun.
Geri alma: `./install-boundary-check.sh --uninstall`.

## 10. [SUDO] Ajan kullanıcısı

```sh
cd "$H"
sudo ./create-agent-user.sh --ceo-user "$(id -un)" --ca ~/tabtab-ca-root.crt --dry-run
sudo ./create-agent-user.sh --ceo-user "$(id -un)" --ca ~/tabtab-ca-root.crt
dseditgroup -o checkmember -m tabtab-agent admin       # beklenen: "no ..."
```
`sysadminctl` parolayı sorar (argümana yazılmaz); sizden yönetici parolası da isteyebilir. Betik: standart kullanıcı, ev dizini `0700`, `~/.config/tabtab/header.sh` (0700), `~/.zprofile` (`HIST_IGNORE_SPACE`, `NODE_EXTRA_CA_CERTS=~/tabtab-ca.crt`), `~/tabtab-ca.crt`, `~/verify-boundary.sh` ve CEO yollarının erişilemez olduğunu **ön kontrol** eder.
Beklenen: `OK: admin değil`, `OK: sudo yetkisi yok`, `OK: CEO hassas yolları ajan kullanıcısından erişilemez (ön kontrol)`.
Claude Code: **yalnız bu kullanıcıda** kurulur ve çalışır. Hızlı kullanıcı değiştirme ile `tabtab-agent` oturumuna geçin, Anthropic'in güncel kurulum belgesini izleyin. CEO hesabınızdan `~/.claude*` yedeklenip kaldırılır, tarayıcıdan claude-in-chrome eklentisi silinir (§11.5-2); sonra `~/tabtab-deploy/verify-boundary.sh --ceo` → 0.
Geri alma: Sistem Ayarları > Kullanıcılar ve Gruplar > `tabtab-agent` sil (ya da `sudo sysadminctl -deleteUser tabtab-agent`).

## 11. İlk passkey

```sh
cd ~/tabtab-deploy && ./stack tabtab enroll-code
```
Önce `./stack tabtab doctor` (salt okunur) eksikleri ve sıradaki adımları listeler. Beklenen: 8 kelimelik kod (10 dk, tek kullanım). Tarayıcıda `https://tabtab.home.arpa` açın (kurulum sihirbazı açılır; `/kurulum` doğrudan kod ekranıdır), kodu girin, passkey'i oluşturun (Touch ID). Adres çubuğunda kilit ve **geçerli sertifika** görünmeli (adım 5 yapıldıysa uyarı çıkmaz).
**İkinci passkey (önerilir):** aynı oturumda Ayarlar > Güvenlik sekmesinden **Passkey ekle** ile ikinci bir passkey ekleyin (mevcut passkey'inizle onay ister; telefon ya da başka cihaz; sihirbazın Passkey adımındaki "İkinci passkey ekle" düğmesi de aynı işi yapar). Aynı sekme passkey'leri adlandırır ve iptal eder (son passkey iptal edilemez). Cihaz kaybında kurtarma: `./stack tabtab recover`.
Geri alma: yeni kayıt için veritabanını sıfırlamak ayrı karardır; kayıt kodu yalnız passkey yokken işler.

## 12. Ajan token'ı ve `claude mcp add` **[AJAN oturumu]**

1. Tarayıcıda (CEO oturumunuz) Ayarlar > Ajanlar'dan ajanı (ör. `backend-engineer`) açın, token oluşturun (passkey onayı), kapsam/proje seçin, süre: 7 gün (seçenekler 7, 30, 90). Token **bir kez** gösterilir; panoya kopyalayın.
2. `tabtab-agent` oturumunda token'ı kabuğa yazmadan dosyaya alın (pano → dosya; komut satırında token yok):
   ```sh
   umask 077; mkdir -p ~/.config/tabtab
   pbpaste > ~/.config/tabtab/backend-engineer.token && chmod 600 ~/.config/tabtab/backend-engineer.token
   pbcopy < /dev/null            # panoyu temizle
   ```
3. Kayıt (token yapılandırmaya yazılmaz; başlık betikten üretilir, §9.3-4). Komutu **başında boşlukla** yazın:
   ```sh
    claude mcp add-json tabtab '{"type":"http","url":"https://tabtab.home.arpa/mcp","headersHelper":"~/.config/tabtab/header.sh backend-engineer"}' --scope user
   ```
   **Yedek yol** (yalnız `headersHelper` bu Claude Code sürümünde çalışmıyorsa; T-29 doğrular): `claude mcp add --transport http tabtab https://tabtab.home.arpa/mcp --header "Authorization: Bearer $(cat ~/.config/tabtab/backend-engineer.token)" --scope user` ardından `chmod 600 ~/.claude.json`. **Sızıntı notu:** bu yolda token düz metin olarak `~/.claude.json` içine yazılır; yalnız 0600 ve yalnız `tabtab-agent` ev dizininde kabul edilir, yedeklere/`git`e girmemelidir. `--scope project` ve repodaki `.mcp.json` **yasak**.
4. Doğrulama:
   ```sh
   claude mcp list                      # tabtab ... connected
   stat -f '%Lp %N' ~/.claude.json ~/.config/tabtab/*.token ~/.config/tabtab/header.sh     # 600 / 600 / 700
   ```
   Claude Code'da `/mcp`: araç listesi; `list_projects` yalnız token'a bağlı projeleri döner.
İptal: arayüzden token iptal → sonraki araç çağrısı `401` alır.

## 13. Sınır kanıtı (iki mod) ve kayıt

**[CEO] kendi kullanıcınızda** (Claude Code çalışmıyorken):
```sh
~/tabtab-deploy/verify-boundary.sh --ceo --out ~/tabtab-deploy/verify-ceo-$(date +%Y%m%d).txt
echo "çıkış=$?"
```
Beklenen: tüm satırlar `GEÇTİ`, çıkış `0`. Dosyanın son satırı `SHA256 ...`.
LAN sınaması (N-1; `--ceo` ile birlikte de verilebilir): `~/tabtab-deploy/verify-boundary.sh --lan-check --lan-ip $(ipconfig getifaddr en0)`; LAN adresinden 443 ve 8443'e `/mcp` ile Bearer'lı istek 403 ya da bağlantı reddi olmalı, çıkış `0`.
Olumsuz sınama (KA-24): CEO kullanıcısında kısa süre uzun süren bir `claude` süreci (ör. `claude` etkileşimli oturumu) açıkken `--ceo` **çıkış 1** vermelidir; sonra kapatın. (`claude --version` ihlal sayılmaz.)

**[AJAN] `tabtab-agent` kullanıcısının kendi grafik oturumunda** (`sudo -u` ile **değil**; hızlı kullanıcı değiştirme):
```sh
~/verify-boundary.sh --agent --ceo-user <CEO_KULLANICI_ADI> --out ~/verify-boundary-agent-$(date +%Y%m%d).txt
echo "çıkış=$?"
```
Beklenen: `docker ps` bağlantı hatası; `ls ~CEO/.colima` izin reddi; `touch /Library/TabTab/anchors/x` ve `/Library/TabTab/anchor-spool/x` izin reddi; Colima SSH anahtarı okunamıyor (Colima SSH portunu `--ssh-port N` ile verirseniz "port açık ama anahtar okunamıyor" bilgisi); `healthz` → `200 ok`; `/mcp` Bearer'sız → `401`. Çıkış `0`.
Çıktı dosyasını (özet satırıyla birlikte) CEO kullanıcısına `sudo cp` ile alıp `~/tabtab-deploy/` altına koyun; kayda dosya adı ve SHA256 satırı yazılır.

## 14. Kurulum kaydı şablonu (KA-24 kanıtı, qa-engineer T-13'te okur)

`~/tabtab-deploy/kurulum-kaydi-YYYYMMDD.txt`:

```
TabTab kurulum kaydı
Tarih:                 YYYY-MM-DD HH:MM (İstanbul)
macOS:                 sw_vers çıktısı
Colima / Lima:         colima version çıktısı
Docker Desktop:        yok (ls -l /var/run/docker.sock -> No such file)
CA:                    kök SHA-256 = ...   ara SHA-256 = ...   bitiş = ...
CA ad kısıtı testi:    test-name-constraints.sh çıktısı (4 GEÇTİ)
Telefon parmak izi:    eşleşti / eşleşmedi (cihaz, tarih)            [KA-31]
/etc/hosts, pf:        dscacheutil ve pfctl -s nat çıktıları
Çapa:                  ls -lde /Library/TabTab/* ; ilk anchors/*.log satırı
Dinleyiciler:          lsof çıktısı (yalnız 127.0.0.1[:8443]; LAN yayını varsa D-1 kaydı)
Yığın:                 ./stack up çıktısı (imza doğrulandı), ./stack status
İlk passkey:           tarih; ikinci passkey: evet/hayır
Ajan kullanıcısı:      dseditgroup ... admin -> no
Ajan kaydı:            claude mcp list (tabtab ... connected), stat çıktıları
verify-boundary --ceo:   <dosya adı>  SHA256 = ...  çıkış 0
verify-boundary --agent: <dosya adı>  SHA256 = ...  çıkış 0
KA-31 (telefon):       giriş + test spec imzası: başarılı / başarısız (iOS sürümü, ağ)
İmza (CEO):            ...
```
Dosyanın SHA-256'sı (`shasum -a 256 kurulum-kaydi-*.txt`) denetime `setupRecorded` olarak yazılır (C-34).

---

## 15. [CEO] Güncelleme ve geri yükleme (B4, spec-0004)

Güncelleme **yalnız host'ta, CEO kullanıcısıyla** yürür; arayüzden başlatılamaz (Ayarlar > Güncelleme yalnız durumu gösterir). Önkoşul: `cosign`, `node` 24 ve derlenmiş güncelleyici (`npm run build -w apps/server`). Yeni sürümün imaj adresini GitHub release özetinden alın (`release.yml` "release.env satırları").

```
./stack tabtab update --image ghcr.io/<sahip>/<repo>/tabtab@sha256:<digest> --version <x.y.z>
```

Sıra: cosign doğrulama (kimlik ve sağlayıcı kodda sabit; gevşetme bayrağı yok) → bakım (yazma 503) → şifreli yedek + geri dönüş anlık görüntüsü → `docker pull` → migration → başlat → sağlık. Çıkış kodu 0 kuruldu, 1 imza/politika reddi (hiçbir şey değişmedi), 2 otomatik geri dönüldü (eski imaj, veritabanı anlık görüntüden), 3 geri dönüş de başarısız: bakım açık kalır; `/backups/pre-update-*.db` dosyası silinmez, elle müdahale edin.

Geri yükleme (şifreli yedekten): `./stack tabtab restore daily-YYYYMMDD.full.age --identity ~/tabtab-backup.key` (çapa yedekten ilerideyse önce uyarır; bilinçli kayıp için `--accept-loss`).

## Döndürme (CA ömrü 1 yıl, §11.4)

Bitişe 30 gün kala `verify-boundary.sh --ceo` UYARI verir. Döndürme: `./stack down`; `ca/make-intermediate-ca.sh --force` (yeni kök+ara); `ca/test-name-constraints.sh`; adım 5'i yenile (Mac + telefon, eski kökü sil); `~/tabtab-ca-root.crt` dosyasını ajan kullanıcısına yeniden kopyala (`create-agent-user.sh --ca ...`); `./stack up`. Yeni parmak izini kayda yazın. Passkey'ler etkilenmez (rp.id alan adına bağlıdır, CA'ya değil).

## Tam geri alma (sıra)

`./install-boundary-check.sh --uninstall` → `./stack down` → `colima stop && colima delete` → `sudo ./install-pf.sh --uninstall` → `sudo ./install-hosts.sh --remove` → `sudo ./install-anchor.sh --uninstall` → `./apply-colima-config.sh --remove` → `security remove-trusted-cert ~/tabtab-ca-root.crt` → ajan kullanıcısını sil.

## Karar notları (CEO'dan cevap bekleyen / spec'ten sapmalar)

- **D-1 Telefon ve LAN (KA-31).** Varsayılan yalnız `127.0.0.1` (en güvenli). Telefon için: Mac'e DHCP ayırması verin, `--lan-ip <IP>` ile `apply-colima-config.sh`, `install-pf.sh`, `install-boundary-check.sh` yeniden çalıştırın, yönlendirici DNS'ine `tabtab.home.arpa → <IP>` kaydı ekleyin (olmuyorsa Mac'te `dnsmasq` + telefonda elle DNS). Bedeli: Mac, LAN'dan `<IP>:8443`'te CEO oturumuna açık olur (`/mcp` ve Bearer'lı istek Caddy'de 403, uygulamada da kaynak listesiyle reddedilir). Telefon testi yapmayacaksanız bu adımı atlayın; KA-31 o zaman ertelenir.
- **D-2 Kök de ad kısıtlı (spec'ten sapma).** Spec "kök değil, ara CA güvenilir yapılsın" der. iOS yalnız kök sertifikayı tam güvenilir yapabilir ve Caddy kök anahtarını da ister (anahtar VM'de). Bu yüzden kök de `permitted DNS tabtab.home.arpa` taşır: kök anahtarı sızsa bile başka bir ad için geçerli sertifika çıkmaz (`test-name-constraints.sh` kanıtlar). Spec'e uygun saf ara-CA güveni isterseniz `~/tabtab-ca-intermediate.crt` dosyasını kullanın; macOS/iOS'ta çapa olarak kabulü ve çapa kısıtının uygulanması cihaza bağlıdır, test edilmelidir.
- **D-3 Spool izni (spec'ten sapma).** Spec "0733 sticky" der; bu mod ajan kullanıcısına da yazma izni verir ve KA-24'ü (`anchor-spool/x` izin reddi) geçemez. Yerine `0700 root` + yalnız CEO için ACL (ekleme) kullanıldı.
- **D-4 Port ayrımı (T-11 değişikliği).** Colima kaynak adresini taşımadığı için `remote_ip 127.0.0.1` kuralı çalışmazdı. `Caddyfile` iki dinleyiciye bölündü: konuk 443 (yalnız host loopback; `/mcp` serbest, `X-Forwarded-For: 127.0.0.1`), konuk 444 (LAN; `/mcp` ve Bearer 403). `compose.yaml` 444'ü, `stack` `pki/` denetimini ekler. Caddy sürümüyle `pki` bloğu ve port ayrımı T-13'te çalıştırılıp doğrulanmalıdır (bu makinede çalıştırılmadı).
