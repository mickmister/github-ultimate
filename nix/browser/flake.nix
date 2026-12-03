{
  description = "Scoped Pi Web browser diagnostics tools (native Node/pnpm use project locks)";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/50ab793786d9de88ee30ec4e4c24fb4236fc2674";
  outputs = { self, nixpkgs }: let
    system = "x86_64-linux";
    pkgs = import nixpkgs { inherit system; };
  in { devShells.${system}.default = pkgs.mkShell {
    packages = with pkgs; [ ripgrep ffmpeg xorg.xorgserver ];
    GST_PLUGIN_SYSTEM_PATH_1_0 = "${pkgs.gst_all_1.gst-libav}/lib/gstreamer-1.0:${pkgs.gst_all_1.gst-plugins-base}/lib/gstreamer-1.0:${pkgs.gst_all_1.gst-plugins-bad}/lib/gstreamer-1.0";
    LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath (with pkgs; [
      harfbuzz vulkan-loader icu stdenv.cc.cc.lib systemd libxml2 sqlite libxslt lcms2 libgcrypt libgpg-error libwebp libepoxy (libjpeg_turbo.override { enableJpeg8 = true; }) libpng zlib freetype fontconfig enchant libtasn1 libpsl nghttp2 libglvnd
      gtk4 graphene libevent.out libopus gst_all_1.gstreamer gst_all_1.gst-plugins-base
      gst_all_1.gst-plugins-bad gst_all_1.gst-libav flite libavif harfbuzzFull wayland libmanette
      libsecret hyphen libGL x264 alsa-lib nss nspr at-spi2-atk cups dbus
      libdrm mesa pango cairo gdk-pixbuf glib gtk3 expat libxkbcommon
      xorg.libX11 xorg.libXcomposite xorg.libXdamage xorg.libXext xorg.libXfixes
      xorg.libXrandr xorg.libxcb
    ]);
  }; };
}
