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
  INCLUDES=(-I"$TMP/inc")
  while IFS= read -r dir; do INCLUDES+=(-I"$dir"); done < <(find "$ROOT/ios" -type d)
  IOS_OK=1
  while IFS= read -r file; do
    if ! xcrun --sdk iphonesimulator clang -fsyntax-only -fobjc-arc -fmodules -Wall \
        -target arm64-apple-ios15.0-simulator "${INCLUDES[@]}" "$file"; then
      echo "iOS error in $file"; IOS_OK=0
    fi
  done < <(find "$ROOT/ios" -name '*.m')
  if [ "$IOS_OK" = 1 ]; then echo "iOS OK"; else CODE=1; fi
else
  echo "iOS skipped: no react-native"; CODE=1
fi

echo "--- Android"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
ANDROID_JAR="$(ls -d "$SDK"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)"
AAR="$(find "$HOME/.gradle/caches" -name 'react-android-*.aar' 2>/dev/null | sort -V | tail -1)"
CACHE="$HOME/.gradle/caches/modules-2/files-2.1"
latest() { find "$CACHE" -name "$1" 2>/dev/null | grep -v -- '-sources' | sort -V | tail -1; }
COMPILER="$(latest 'kotlin-compiler-embeddable-2*.jar')"
KV="$(basename "$COMPILER" .jar | sed 's/kotlin-compiler-embeddable-//')"
JAVA_HOME_DIR="$(/usr/libexec/java_home 2>/dev/null)"
[ -d "$JAVA_HOME_DIR" ] || JAVA_HOME_DIR="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
JAVA="$JAVA_HOME_DIR/bin/java"
echo "android.jar: ${ANDROID_JAR:-not found}"
echo "react-android: ${AAR:-not found}"
echo "kotlin: ${KV:-not found}"
if [ -n "$ANDROID_JAR" ] && [ -n "$AAR" ] && [ -n "$COMPILER" ] && [ -x "$JAVA" ]; then
  (cd "$TMP" && unzip -q -o "$AAR" classes.jar)
  STDLIB="$(latest "kotlin-stdlib-$KV.jar")"
  KCP="$COMPILER:$STDLIB:$(latest "kotlin-script-runtime-$KV.jar"):$(latest "kotlin-reflect-*.jar"):$(latest "kotlin-daemon-embeddable-$KV.jar"):$(latest 'trove4j-*.jar'):$(latest 'kotlinx-coroutines-core-jvm-*.jar'):$(latest 'annotations-13.0.jar')"
  mkdir -p "$TMP/out"
  "$JAVA" -cp "$KCP" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -nowarn \
    -cp "$ANDROID_JAR:$TMP/classes.jar:$STDLIB" -d "$TMP/out" \
    $(find "$ROOT/android/src/main" -name '*.kt') 2>&1 | grep -v '^warning:'
  if [ -f "$TMP/out/com/rentgen/RentgenNativeModule.class" ] && [ -f "$TMP/out/com/rentgen/RentgenNativePackage.class" ]; then
    echo "Android OK"
  else
    echo "Android error"; CODE=1
  fi
else
  echo "Android skipped"; CODE=1
fi
exit $CODE
