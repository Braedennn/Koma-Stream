#!/bin/bash
# Builds the small ffmpeg.exe that draws subtitles into saved videos on Windows.
# Runs on Ubuntu with: gcc-mingw-w64-x86-64-posix g++-mingw-w64-x86-64-posix nasm meson pkg-config
# With x264 in it the program is under the GPL, version 3. Koma only starts it, as a program of its own.
# The result, with the licenses of its parts, goes into the folder out.
set -euo pipefail
FFMPEG=n7.1.1 FREETYPE=VER-2-13-3 FRIBIDI=v1.0.16 HARFBUZZ=10.4.0 LIBASS=0.17.3
X264=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
T=x86_64-w64-mingw32 P=$PWD/prefix
export PKG_CONFIG_LIBDIR=$P/lib/pkgconfig PKG_CONFIG_PATH=
mkdir -p out "$P"
get() { [ -d "$3" ] || git clone -q --depth 1 -b "$2" "https://github.com/$1" "$3"; }
get freetype/freetype $FREETYPE freetype & get fribidi/fribidi $FRIBIDI fribidi & get harfbuzz/harfbuzz $HARFBUZZ harfbuzz &
get libass/libass $LIBASS libass & get FFmpeg/FFmpeg $FFMPEG ffmpeg & wait
[ -d x264 ] || { git init -q x264; git -C x264 fetch -q --depth 1 https://code.videolan.org/videolan/x264.git $X264; git -C x264 checkout -q FETCH_HEAD; }

cat > cross.txt <<END
[binaries]
c = '$T-gcc-posix'
cpp = '$T-g++-posix'
ar = '$T-ar'
strip = '$T-strip'
windres = '$T-windres'
pkg-config = 'pkg-config'
[host_machine]
system = 'windows'
cpu_family = 'x86_64'
cpu = 'x86_64'
endian = 'little'
END
lib() { (cd "$1"; shift; meson setup build --cross-file ../cross.txt --prefix "$P" --libdir lib --buildtype release --default-library static "$@" >/dev/null; ninja -C build install >/dev/null); }
lib freetype -Dharfbuzz=disabled -Dpng=disabled -Dbrotli=disabled -Dbzip2=disabled -Dzlib=internal
lib fribidi -Ddocs=false -Dbin=false -Dtests=false
lib harfbuzz -Dtests=disabled -Ddocs=disabled -Dutilities=disabled -Dglib=disabled -Dgobject=disabled -Dcairo=disabled -Dicu=disabled -Dfreetype=enabled
(cd libass; ./autogen.sh >/dev/null 2>&1; CC=$T-gcc-posix ./configure --host=$T --prefix="$P" --disable-shared --enable-static --disable-fontconfig --disable-libunibreak >/dev/null; make -j"$(nproc)" install >/dev/null)
(cd x264; ./configure --host=$T --cross-prefix=$T- --prefix="$P" --enable-static --disable-cli --disable-opencl --bit-depth=8 --chroma-format=420 >/dev/null; make -j"$(nproc)" install >/dev/null 2>&1)

cd ffmpeg
./configure --arch=x86_64 --target-os=mingw32 --enable-cross-compile --cross-prefix=$T- --cc=$T-gcc-posix --cxx=$T-g++-posix --ld=$T-g++-posix \
  --pkg-config=pkg-config --pkg-config-flags=--static --extra-ldflags=-static --disable-debug --disable-doc --disable-ffplay --disable-ffprobe \
  --disable-autodetect --disable-network --disable-everything --enable-gpl --enable-version3 --enable-libx264 --enable-libass \
  --enable-protocol=file,pipe --enable-demuxer=mov --enable-muxer=mp4 --enable-parser=h264,hevc,aac --enable-decoder=h264,hevc \
  --enable-encoder=libx264 --enable-filter=ass,scale,format,null --enable-bsf=h264_mp4toannexb,hevc_mp4toannexb,extract_extradata \
  || { tail -30 ffbuild/config.log; exit 1; }
make -j"$(nproc)" >/dev/null
cp ffmpeg.exe ../out/; cd ..
$T-strip out/ffmpeg.exe
{
  echo "ffmpeg.exe is a small build of FFmpeg, made for Koma by tools/build-ffmpeg.sh in Koma's source code."
  echo "It is free software under the GNU General Public License, version 3. Its source code, unchanged:"
  printf '  %s\n' "https://github.com/FFmpeg/FFmpeg $FFMPEG" "https://code.videolan.org/videolan/x264 $X264" "https://github.com/libass/libass $LIBASS" \
    "https://github.com/freetype/freetype $FREETYPE" "https://github.com/fribidi/fribidi $FRIBIDI" "https://github.com/harfbuzz/harfbuzz $HARFBUZZ"
  echo "The licenses of its parts follow. x264 is under the same license as FFmpeg here, and FriBidi under the GNU Lesser General Public License."
  for file in ffmpeg/COPYING.GPLv3 fribidi/COPYING libass/COPYING freetype/docs/FTL.TXT harfbuzz/COPYING; do printf '\n\n===== %s =====\n\n' "$file"; cat "$file"; done
} > out/ffmpeg-LICENSE.txt
ls -la out
