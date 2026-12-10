#!/bin/bash
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
CODE=0

RN="${RN_DIR:-}"
if [ -z "$RN" ]; then
  while IFS= read -r dir; do
    if [ -f "$dir/React/Base/RCTBridgeModule.h" ]; then RN="$dir"; break; fi
  done < <(find "$HOME/Work" "$HOME/Projects" "$HOME/WebstormProjects" -maxdepth 6 -type d -path '*/node_modules/react-native' -prune -print 2>/dev/null)
fi
echo "react-native: ${RN:-not found}"
[ -n "$RN" ] && grep -m1 '"version"' "$RN/package.json"

echo "--- iOS"
if [ -n "$RN" ]; then
  mkdir -p "$TMP/inc/React"
  find "$RN/React" -name '*.h' -exec ln -sf {} "$TMP/inc/React/" \;
  mkdir -p "$TMP/inc/RCTDeprecation"
  find "$RN/ReactApple" -name 'RCTDeprecation.h' -exec ln -sf {} "$TMP/inc/RCTDeprecation/" \; 2>/dev/null
  if xcrun --sdk iphonesimulator clang -fsyntax-only -fobjc-arc -fmodules -Wall \
      -target arm64-apple-ios15.0-simulator -I"$TMP/inc" "$ROOT/ios/RentgenNative.m"; then
    echo "iOS OK"
  else
    echo "iOS error:"; CODE=1
  fi
else
  echo "iOS skipped: no react-native"; CODE=1
fi

echo "--- Android"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
ANDROID_JAR="$(ls -d "$SDK"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)"
AAR="$(find "$HOME/.gradle/caches" -name 'react-android-*.aar' 2>/dev/null | sort -V | tail -1)"
echo "android.jar: ${ANDROID_JAR:-not found}"
echo "react-android: ${AAR:-not found}"
JAVAC="$(/usr/libexec/java_home 2>/dev/null)/bin/javac"
[ -x "$JAVAC" ] || JAVAC="$(command -v javac)"
if [ -z "$JAVAC" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
  JAVAC="/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/javac"
fi
echo "javac: ${JAVAC:-not found}"
if [ -n "$ANDROID_JAR" ] && [ -n "$AAR" ] && [ -n "$JAVAC" ]; then
  (cd "$TMP" && unzip -q -o "$AAR" classes.jar)
  mkdir -p "$TMP/out"
  if "$JAVAC" -source 8 -target 8 -nowarn -d "$TMP/out" -cp "$ANDROID_JAR:$TMP/classes.jar" \
      "$ROOT"/android/src/main/java/com/rentgen/*.java 2>&1 | grep -v "^warning: \[options\]"; then :; fi
  if [ -f "$TMP/out/com/rentgen/RentgenNativeModule.class" ]; then echo "Android OK"; else echo "Android error:"; CODE=1; fi
else
  echo "Android skipped"; CODE=1
fi
exit $CODE
