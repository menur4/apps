#!/usr/bin/env bash
# Rassemble dans repo/ les dernières versions APK de chaque appli listée dans apps.json,
# à partir des releases GitHub de leur dépôt source, puis dépose les « nouveautés » (fr-FR).
# Variables : GH_TOKEN (lecture des releases des dépôts sources, y compris privés), FDROID_KEYSTORE_BASE64.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${GH_TOKEN:?GH_TOKEN manquant (secret APPS_READ_TOKEN)}"

mkdir -p repo
if [ -n "${FDROID_KEYSTORE_BASE64:-}" ]; then
  echo "$FDROID_KEYSTORE_BASE64" | base64 -d > keystore.p12
fi

AAPT2=$(ls "${ANDROID_HOME:-/usr/local/lib/android/sdk}"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1 || true)

jq -c '.apps[]' apps.json | while read -r app; do
  id=$(jq -r '.id' <<<"$app")
  src=$(jq -r '.repo' <<<"$app")
  needle=$(jq -r '.release_body_contains // ""' <<<"$app")
  keep=$(jq -r '.keep // 3' <<<"$app")
  whatsnew=$(jq -r '.whatsnew_path // ""' <<<"$app")
  echo "== $id (depuis $src)"

  releases=$(gh api "repos/$src/releases?per_page=100" | jq -r --arg n "$needle" --argjson k "$keep" '
    [ .[] | select((.assets | length) > 0) | select($n == "" or ((.body // "") | contains($n))) ]
    | sort_by(.published_at) | reverse | .[:$k] | .[]
    | "\(.tag_name) \(.assets[0].url)"')
  if [ -z "$releases" ]; then
    echo "::warning::Aucune release APK trouvée pour $id dans $src" >&2
    continue
  fi

  latest=""
  while read -r tag url; do
    safe=${tag//[^A-Za-z0-9._-]/_}
    out="repo/${id}_${safe}.apk"
    curl -sSfL -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/octet-stream" -o "$out" "$url"
    echo "APK $tag -> $out"
    [ -n "$latest" ] || latest="$out"
  done <<<"$releases"

  # Nouveautés : fichier texte du dépôt source, rattaché au versionCode de la dernière APK.
  if [ -n "$whatsnew" ] && [ -n "$AAPT2" ] && [ -n "$latest" ]; then
    vc=$("$AAPT2" dump badging "$latest" | sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p" | head -1)
    if [ -n "$vc" ]; then
      dir="metadata/$id/fr-FR/changelogs"
      mkdir -p "$dir"
      if gh api "repos/$src/contents/$whatsnew" -H "Accept: application/vnd.github.raw" > "$dir/$vc.txt" 2>/dev/null; then
        echo "Nouveautés -> $dir/$vc.txt"
      else
        rm -f "$dir/$vc.txt"
        echo "::notice::Pas de fichier de nouveautés ($whatsnew) dans $src" >&2
      fi
    fi
  fi
done
