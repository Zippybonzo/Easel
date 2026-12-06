{
  "targets": [
    {
      "target_name": "spotlight",
      "conditions": [
        ["OS=='mac'", {
          "sources": ["spotlight.mm"],
          "xcode_settings": {
            "CLANG_ENABLE_OBJC_ARC": "YES",
            "MACOSX_DEPLOYMENT_TARGET": "11.0",
            "OTHER_CFLAGS": ["-fobjc-arc"]
          },
          "link_settings": {
            "libraries": ["-framework Foundation", "-framework CoreSpotlight"]
          }
        }]
      ]
    }
  ]
}
