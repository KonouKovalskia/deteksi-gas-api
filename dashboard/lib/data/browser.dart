import 'dart:js_interop';

export 'package:flutter_web_plugins/url_strategy.dart' show usePathUrlStrategy;

@JS('guardCall')
external JSPromise<JSString> _request(
  JSString path,
  JSString method,
  JSString body,
);
@JS('guardListen')
external void _listen(JSFunction callback);
@JS('guardClose')
external void closeStream();
@JS('guardId')
external JSString _unique();
@JS('reduceMotion')
external JSBoolean _reduceMotion();
@JS('guardMotion')
external JSBoolean _motion([JSBoolean value]);
bool readMotion() => _motion().toDart;
bool saveMotion(bool value) => _motion(value.toJS).toDart;

Future<String> request(String path, String method, String body) async =>
    (await _request(path.toJS, method.toJS, body.toJS).toDart).toDart;
void listen(void Function(String, String) onEvent) => _listen(
  ((JSString event, JSString payload) {
    onEvent(event.toDart, payload.toDart);
  }).toJS,
);
String unique() => _unique().toDart;
bool reduceMotion() => _reduceMotion().toDart;
