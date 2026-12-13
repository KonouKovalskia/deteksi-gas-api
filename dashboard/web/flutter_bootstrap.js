{{flutter_js}}
{{flutter_build_config}}
// bridge.js owns the sole push service worker. Never cache telemetry or sessions.
_flutter.loader.load({config: {canvasKitBaseUrl: '/canvaskit/'}});
