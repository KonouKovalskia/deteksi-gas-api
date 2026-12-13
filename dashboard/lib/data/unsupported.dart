// Widget tests may render the UI on the Dart VM. Transport is web-only.
Never _unsupported() => throw UnsupportedError('LPG Guard memerlukan browser.');
Future<String> request(String path, String method, String body) async =>
    _unsupported();
void listen(void Function(String, String) onEvent) => _unsupported();
void closeStream() {}
String unique() => _unsupported();
bool reduceMotion() => true;
bool readMotion() => false;
bool saveMotion(bool value) => true;
void usePathUrlStrategy() => _unsupported();
