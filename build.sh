#!/usr/bin/env bash
# Assemble le dépôt F-Droid « Mes applis » dans fdroid/out/ :
#   - les APK déjà déposés dans fdroid/repo/ (la CI y met les dernières versions publiées),
#   - l'index signé (fdroid update, clé keystore.p12 + FDROID_KEYSTORE_PASSWORD),
#   - la page d'accueil avec le QR code d'ajout du dépôt.
set -euo pipefail
cd "$(dirname "$0")"
: "${FDROID_KEYSTORE_PASSWORD:?mot de passe du keystore du dépôt manquant}"
[ -f keystore.p12 ] || { echo "keystore.p12 manquant" >&2; exit 1; }

cp site/repo-icon.png icon.png
mkdir -p repo
rm -f repo/icon.png
chmod 600 config.yml
fdroid update --pretty --use-date-from-apk

# Empreinte de la clé du dépôt : les clients vérifient que l'index est bien signé par elle.
FPR=$(keytool -list -v -keystore keystore.p12 -storetype PKCS12 -storepass "$FDROID_KEYSTORE_PASSWORD" -alias apps \
  | awk -F': ' '/SHA256:/{print $2; exit}' | tr -d ':' | tr 'A-F' 'a-f')
REPO_URL=$(awk '/^repo_url:/{print $2}' config.yml)
HOST=${REPO_URL#https://}
ADD_URL="fdroidrepos://${HOST}?fingerprint=${FPR}"

rm -rf out
mkdir -p out
cp -r repo out/repo
[ -d archive ] && cp -r archive out/archive
cp site/repo-icon.png out/icon.png
python3 - "$ADD_URL" <<'PY'
import sys, qrcode, qrcode.image.svg
img = qrcode.make(sys.argv[1], image_factory=qrcode.image.svg.SvgPathImage, box_size=12, border=2)
img.save("out/add-repo.svg")
PY
sed -e "s|@ADD_URL@|${ADD_URL}|g" -e "s|@FINGERPRINT@|${FPR}|g" -e "s|@REPO_URL@|${REPO_URL}|g" site/index.html > out/index.html
cp site/_headers out/_headers
echo "Dépôt prêt dans fdroid/out ($(ls repo/*.apk | wc -l) APK) — empreinte ${FPR}"
