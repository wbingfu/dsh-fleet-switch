#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
if [ ! -d "$SDK" ]; then
  echo "ERROR: Android SDK not found. Set ANDROID_HOME (need platforms/android-34 and build-tools/34.0.0)." >&2
  exit 1
fi
BUILD_TOOLS="${BUILD_TOOLS:-$SDK/build-tools/34.0.0}"
ANDROID_JAR="${ANDROID_JAR:-$SDK/platforms/android-34/android.jar}"
AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"
for f in "$AAPT2" "$D8" "$ZIPALIGN" "$APKSIGNER" "$ANDROID_JAR"; do
  if [ ! -e "$f" ]; then echo "ERROR: missing $f" >&2; exit 1; fi
done
if ! command -v javac >/dev/null 2>&1 || ! command -v keytool >/dev/null 2>&1; then
  echo "ERROR: JDK 17 (javac, keytool) not found in PATH." >&2
  exit 1
fi

BUILD="$HERE/build"
rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex"

echo "[1/6] aapt2 compile resources"
"$AAPT2" compile --dir "$HERE/app/src/main/res" -o "$BUILD/res.zip"

echo "[2/6] aapt2 link resources + manifest"
"$AAPT2" link -o "$BUILD/unsigned.apk" -I "$ANDROID_JAR" \
  --manifest "$HERE/app/src/main/AndroidManifest.xml" \
  --java "$BUILD/gen" "$BUILD/res.zip"

echo "[3/6] javac"
find "$HERE/app/src/main/java" "$BUILD/gen" -name "*.java" -print0 \
  | xargs -0 javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options \
      -bootclasspath "$ANDROID_JAR" -d "$BUILD/classes"

echo "[4/6] d8 dex"
find "$BUILD/classes" -name "*.class" -print0 \
  | xargs -0 "$D8" --lib "$ANDROID_JAR" --min-api 24 --output "$BUILD/dex"
(cd "$BUILD" && zip -q -j unsigned.apk dex/classes.dex)

echo "[5/6] zipalign"
"$ZIPALIGN" -f -p 4 "$BUILD/unsigned.apk" "$BUILD/aligned.apk"

KEYSTORE="$HERE/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  echo "Generating debug keystore: $KEYSTORE"
  keytool -genkeypair -v -keystore "$KEYSTORE" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=DSH Fleet Debug,O=DSH,C=CN" >/dev/null 2>&1
fi
VERSION="$(grep -oE 'android:versionName="[^"]+"' "$HERE/app/src/main/AndroidManifest.xml" | head -1 | cut -d'"' -f2)"
OUT="$HERE/dsh-fleet-android-$VERSION.apk"

echo "[6/6] apksigner"
"$APKSIGNER" sign --ks "$KEYSTORE" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android \
  --out "$OUT" "$BUILD/aligned.apk"
"$APKSIGNER" verify --verbose "$OUT" | sed -n '1,6p'
echo "APK: $OUT"
echo "size: $(wc -c < "$OUT") bytes"
