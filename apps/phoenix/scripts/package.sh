#!/usr/bin/env bash
# Puts a built Phoenix into something people can open: package.sh <mac|win|linux> <target> <version>.
# Reads target/<target>/release and writes to dist/. On a Mac, universal-apple-darwin joins the
# builds for both chips into one app.
set -euo pipefail
cd "$(dirname "$0")/.."
os=$1 target=$2 version=$3
built="target/$target/release"
name="Easel-Phoenix-$version-$target"
rm -rf dist/stage && mkdir -p dist/stage

case "$os" in
  mac)
    app="dist/stage/Easel Phoenix.app"
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" dist/icon.iconset
    if [ "$target" = universal-apple-darwin ]; then
      lipo -create -output "$app/Contents/MacOS/easel-phoenix" \
        target/{aarch64,x86_64}-apple-darwin/release/easel-phoenix
    else
      cp "$built/easel-phoenix" "$app/Contents/MacOS/"
    fi
    for size in 16 32 128 256 512; do
      sips -z $size $size ../desktop/build/icon.png --out "dist/icon.iconset/icon_${size}x${size}.png" >/dev/null
      double=$((size * 2))
      sips -z $double $double ../desktop/build/icon.png --out "dist/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
    done
    iconutil -c icns dist/icon.iconset -o "$app/Contents/Resources/icon.icns"
    sed "s/@VERSION@/$version/g" crates/app/resources/Info.plist > "$app/Contents/Info.plist"
    # Ad hoc, which is enough to run it but not to get past Gatekeeper on a download.
    codesign --force --sign - "$app"
    ditto -c -k --keepParent "$app" "dist/$name.zip"
    ;;
  win)
    cp "$built/easel-phoenix.exe" "dist/stage/Easel Phoenix.exe"
    (cd dist/stage && 7z a -bso0 "../$name.zip" "Easel Phoenix.exe")
    ;;
  linux)
    install -D "$built/easel-phoenix" "dist/stage/$name/easel-phoenix"
    install -D "$built/phoenix-webview" "dist/stage/$name/phoenix-webview"
    install -D ../desktop/build/icon.png "dist/stage/$name/easel-phoenix.png"
    install -D crates/app/resources/easel-phoenix.desktop "dist/stage/$name/easel-phoenix.desktop"
    tar -C dist/stage -czf "dist/$name.tar.gz" "$name"
    ;;
esac
rm -rf dist/stage dist/icon.iconset
ls -lh dist
