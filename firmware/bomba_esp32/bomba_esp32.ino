// =====================================================================
//  Firmware del banco de pruebas de la bomba - ESP32 DevKit V1
//  Proyecto final DWSSR: monitoreo y detección de anomalías en un motor
//
//  Mide corriente (ACS712), vibración (MPU6050), temperatura (DS18B20) y
//  caudal (YF-S201); publica un mensaje JSON por segundo por MQTT y
//  recibe órdenes para encender, apagar o regular la bomba (PWM).
//
//  Dos formas de conexión (se elige con MODO_USB en config.h):
//    MODO_USB 1 -> por el cable USB: el ESP32 escribe cada mensaje por el
//                  puerto serie y el "puente serial" de la laptop
//                  (npm run puente) lo publica en Mosquitto. No usa WiFi.
//    MODO_USB 0 -> por WiFi: el ESP32 publica directo en el broker MQTT.
//
//  Temas MQTT (<id> = DEVICE_ID):
//    motor/<id>/telemetria  -> publica  1 mensaje por segundo
//    motor/<id>/estado      -> publica  online/offline (retenido + LWT)
//    motor/<id>/corrida     <- recibe   {"runId":"R-1129-03"} (retenido)
//    motor/<id>/control     <- recibe   {"pwm":0..255} | {"cmd":"stop"} | {"cmd":"tare"}
//
//  Bibliotecas (Arduino IDE > Administrar bibliotecas):
//    PubSubClient (Nick O'Leary), ArduinoJson 7.x (Benoit Blanchon),
//    OneWire (Paul Stoffregen), DallasTemperature (Miles Burton)
//  Placa: "ESP32 Dev Module" o "DOIT ESP32 DEVKIT V1" (core esp32 2.x o 3.x)
// =====================================================================
#include <WiFi.h>
#include <Wire.h>
#include <time.h>
#include <sys/time.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <OneWire.h>
#include <DallasTemperature.h>

#include "config.h"  // copia config.example.h como config.h

#define FW_VERSION "1.2.0"

// Si un config.h viejo no define MODO_USB, se usa WiFi como antes
#ifndef MODO_USB
#define MODO_USB 0
#endif
const bool modoUsb = (MODO_USB == 1);

// ---------------------------------------------------------------------
// Temas MQTT
// ---------------------------------------------------------------------
const String T_TELEMETRIA = String("motor/") + DEVICE_ID + "/telemetria";
const String T_ESTADO     = String("motor/") + DEVICE_ID + "/estado";
const String T_CORRIDA    = String("motor/") + DEVICE_ID + "/corrida";
const String T_CONTROL    = String("motor/") + DEVICE_ID + "/control";

// ---------------------------------------------------------------------
// Objetos globales
// ---------------------------------------------------------------------
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
OneWire oneWire(PIN_TEMP);
DallasTemperature ds18b20(&oneWire);

uint8_t MPU_ADDR = 0x68;  // 0x68 (AD0 a GND) o 0x69 (AD0 a 3.3 V); se detecta solo
unsigned long ultimoIntentoMpu = 0;
uint8_t fallasMpuSeguidas = 0;  // lecturas fallidas seguidas del MPU6050
const unsigned long REINTENTO_MPU_MS = 30000;  // buscar el MPU otra vez cada 30 s
const float GRAVEDAD = 9.80665f;
const float MPU_LSB_POR_G = 16384.0f;  // rango +-2 g

// Estado general
String runId = "sin-corrida";
uint32_t seq = 0;            // aumenta en cada ventana, se publique o no
int pwmActual = 0;           // 0..255
float ceroCorrienteMv = 2500.0f;  // salida del ACS712 sin corriente (se calibra)
bool mpuOk = false;
bool tempOk = false;
bool horaOk = false;
unsigned long ultimoBrokerOk = 0;
unsigned long ultimoIntentoMqtt = 0;
unsigned long ultimoIntentoWifi = 0;
unsigned long ultimoContactoPuente = 0;  // modo USB: último mensaje recibido del puente

// Acumuladores de la ventana de 1 s (muestreo a 500 Hz)
uint32_t nMuestras = 0;
double sumaCorrienteMv = 0;
uint32_t nVib = 0;
double sumAx = 0, sumAy = 0, sumAz = 0;
double sumAx2 = 0, sumAy2 = 0, sumAz2 = 0;
unsigned long ultimaMuestraUs = 0;
unsigned long inicioVentanaMs = 0;

// Caudal: pulsos contados por interrupción
volatile uint32_t pulsosCaudal = 0;
void IRAM_ATTR isrCaudal() { pulsosCaudal++; }

// Temperatura: lectura no bloqueante (la conversión tarda ~750 ms)
float ultimaTemperatura = NAN;
unsigned long ultimaPeticionTemp = 0;

// ---------------------------------------------------------------------
// PWM de la bomba (compatible con el core 2.x y 3.x del ESP32)
// ---------------------------------------------------------------------
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
void pwmIniciar() { ledcAttach(PIN_BOMBA, PWM_FRECUENCIA_HZ, PWM_RESOLUCION_BITS); }
void pwmEscribir(int duty) { ledcWrite(PIN_BOMBA, duty); }
#else
const int PWM_CANAL = 0;
void pwmIniciar() {
  ledcSetup(PWM_CANAL, PWM_FRECUENCIA_HZ, PWM_RESOLUCION_BITS);
  ledcAttachPin(PIN_BOMBA, PWM_CANAL);
}
void pwmEscribir(int duty) { ledcWrite(PWM_CANAL, duty); }
#endif

void fijarBomba(int pwm) {
  pwmActual = constrain(pwm, 0, 255);
  pwmEscribir(pwmActual);
  Serial.printf("[bomba] PWM = %d\n", pwmActual);
}

// ---------------------------------------------------------------------
// MPU6050 (lectura directa de registros por I2C, sin bibliotecas)
// ---------------------------------------------------------------------
bool mpuEscribir(uint8_t reg, uint8_t valor) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(valor);
  return Wire.endTransmission() == 0;
}

// Busca dispositivos en el bus I2C e imprime lo que encuentra (diagnóstico)
void escanearI2C() {
  int encontrados = 0;
  Serial.print("[i2c] dispositivos:");
  for (uint8_t dir = 1; dir < 127; dir++) {
    Wire.beginTransmission(dir);
    if (Wire.endTransmission() == 0) {
      Serial.printf(" 0x%02X", dir);
      encontrados++;
    }
  }
  if (encontrados == 0) Serial.print(" ninguno (revisa SDA->21, SCL->22, VCC 3.3 V, GND)");
  Serial.println();
}

bool mpuResponde(uint8_t dir) {
  Wire.beginTransmission(dir);
  return Wire.endTransmission() == 0;
}

bool mpuIniciar() {
  if (mpuResponde(0x68)) MPU_ADDR = 0x68;
  else if (mpuResponde(0x69)) MPU_ADDR = 0x69;
  else return false;

  if (!mpuEscribir(0x6B, 0x00)) return false;  // PWR_MGMT_1: despertar
  delay(50);
  mpuEscribir(0x1C, 0x00);  // ACCEL_CONFIG: +-2 g
  mpuEscribir(0x1A, 0x01);  // CONFIG: filtro pasa-bajas ~184 Hz
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x75);  // WHO_AM_I
  if (Wire.endTransmission(false) != 0) return false;
  Wire.requestFrom(MPU_ADDR, (uint8_t)1);
  uint8_t id = Wire.available() ? Wire.read() : 0;
  // 0x68 original; clones: 0x70, 0x72, 0x98
  Serial.printf("[mpu] encontrado en 0x%02X, WHO_AM_I = 0x%02X\n", MPU_ADDR, id);
  return true;
}

// Si el MPU no respondió al arrancar, se reintenta cada 5 s
// (así se pueden revisar los cables sin volver a subir el código)
// Solo prueba las 2 direcciones posibles (no las 126 del escaneo completo),
// para no detener el muestreo si el bus I2C está mal conectado.
void vigilarMpu() {
  if (mpuOk || millis() - ultimoIntentoMpu < REINTENTO_MPU_MS) return;
  ultimoIntentoMpu = millis();
  mpuOk = mpuIniciar();
  fallasMpuSeguidas = 0;
  Serial.printf("[mpu] %s\n", mpuOk ? "ok" : "sigue sin responder (siguiente intento en 30 s)");
}

// Lee la aceleración en m/s2. Devuelve false si el sensor no responde.
bool mpuLeer(float &ax, float &ay, float &az) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);  // ACCEL_XOUT_H
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, (uint8_t)6) != 6) return false;
  int16_t rx = (Wire.read() << 8) | Wire.read();
  int16_t ry = (Wire.read() << 8) | Wire.read();
  int16_t rz = (Wire.read() << 8) | Wire.read();
  ax = rx / MPU_LSB_POR_G * GRAVEDAD;
  ay = ry / MPU_LSB_POR_G * GRAVEDAD;
  az = rz / MPU_LSB_POR_G * GRAVEDAD;
  return true;
}

// ---------------------------------------------------------------------
// ACS712: calibración del cero (con la bomba APAGADA)
// ---------------------------------------------------------------------
void calibrarCeroCorriente() {
  int pwmPrevio = pwmActual;
  if (pwmPrevio > 0) {
    fijarBomba(0);
    delay(1500);  // esperar a que la bomba se detenga
  }
  double suma = 0;
  const int n = 1000;
  for (int i = 0; i < n; i++) {
    suma += analogReadMilliVolts(PIN_CORRIENTE) * FACTOR_DIVISOR;
    delayMicroseconds(500);
  }
  ceroCorrienteMv = suma / n;
  Serial.printf("[acs712] cero = %.1f mV (esperado ~2500 mV)\n", ceroCorrienteMv);
  if (pwmPrevio > 0) fijarBomba(pwmPrevio);
}

// ---------------------------------------------------------------------
// Hora UTC en formato ISO 8601 con milisegundos
// ---------------------------------------------------------------------
bool horaSincronizada() {
  time_t ahora = time(nullptr);
  return ahora > 1700000000;  // posterior a noviembre de 2023
}

String marcaDeTiempo() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  struct tm t;
  gmtime_r(&tv.tv_sec, &t);
  char buf[32];
  snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d.%03ldZ", t.tm_year + 1900,
           t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, (long)(tv.tv_usec / 1000));
  return String(buf);
}

// ---------------------------------------------------------------------
// WiFi y MQTT (reconexión sin bloquear el muestreo)
// ---------------------------------------------------------------------
void conectarWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("[wifi] conectando a %s", WIFI_SSID);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[wifi] conectado, IP %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("[wifi] sin conexion; se reintentara en segundo plano");
  }
}

void vigilarWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - ultimoIntentoWifi < 10000) return;
  ultimoIntentoWifi = millis();
  Serial.println("[wifi] reconectando...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void publicarEstado(bool online) {
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["online"] = online;
  if (online) {
    doc["pwm"] = pwmActual;
    doc["runId"] = runId;
    doc["ip"] = modoUsb ? String("usb") : WiFi.localIP().toString();
    doc["fw"] = FW_VERSION;
    if (horaOk) doc["ts"] = marcaDeTiempo();
  }
  char buf[256];
  size_t len = serializeJson(doc, buf, sizeof(buf));
  if (modoUsb) {
    Serial.print("@E ");  // el puente lo publica en motor/<id>/estado
    Serial.write((const uint8_t *)buf, len);
    Serial.println();
  } else {
    mqtt.publish(T_ESTADO.c_str(), (const uint8_t *)buf, len, true);
  }
}

// Órdenes que llegan por MQTT (modo WiFi) o por el puente serial (modo USB)
void procesarCorrida(JsonDocument &doc, bool vacio) {
  const char *nuevo = vacio ? nullptr : doc["runId"].as<const char *>();
  runId = (nuevo && strlen(nuevo) > 0) ? String(nuevo) : String("sin-corrida");
  Serial.printf("[corrida] runId = %s\n", runId.c_str());
  publicarEstado(true);
}

void procesarControl(JsonDocument &doc) {
  if (!doc["pwm"].isNull()) {
    fijarBomba(doc["pwm"].as<int>());
  }
  const char *cmd = doc["cmd"].as<const char *>();
  if (cmd && strcmp(cmd, "stop") == 0) fijarBomba(0);
  if (cmd && strcmp(cmd, "tare") == 0) calibrarCeroCorriente();
  publicarEstado(true);
}

void alRecibirMensaje(char *topic, byte *payload, unsigned int length) {
  String tema(topic);
  JsonDocument doc;
  bool vacio = (length == 0);
  if (!vacio) {
    DeserializationError err = deserializeJson(doc, payload, length);
    if (err) {
      Serial.printf("[mqtt] JSON invalido en %s: %s\n", topic, err.c_str());
      return;
    }
  }

  if (tema == T_CORRIDA) procesarCorrida(doc, vacio);
  else if (tema == T_CONTROL) procesarControl(doc);
}

void vigilarMqtt() {
  if (mqtt.connected()) {
    ultimoBrokerOk = millis();
    mqtt.loop();
    return;
  }
  if (WiFi.status() != WL_CONNECTED) return;
  if (millis() - ultimoIntentoMqtt < 5000) return;
  ultimoIntentoMqtt = millis();

  String clientId = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  String lwt = String("{\"deviceId\":\"") + DEVICE_ID + "\",\"online\":false}";
  Serial.printf("[mqtt] conectando a %s:%d ... ", MQTT_HOST, MQTT_PORT);
  bool ok = mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS, T_ESTADO.c_str(), 1, true,
                         lwt.c_str());
  if (ok) {
    Serial.println("ok");
    mqtt.subscribe(T_CORRIDA.c_str(), 1);
    mqtt.subscribe(T_CONTROL.c_str(), 1);
    publicarEstado(true);
    ultimoBrokerOk = millis();
  } else {
    // -4 timeout, -2 sin red/broker, 4 usuario/contraseña, 5 no autorizado
    Serial.printf("fallo (estado %d)\n", mqtt.state());
  }
}

// Seguridad: si se pierde la comunicación (broker en WiFi, puente en USB)
// por mucho tiempo con la bomba encendida, el ESP32 la apaga solo
void vigilarFailsafe() {
  if (pwmActual == 0) return;
  bool perdido = modoUsb ? (millis() - ultimoContactoPuente > FAILSAFE_SIN_BROKER_MS)
                         : (!mqtt.connected() && millis() - ultimoBrokerOk > FAILSAFE_SIN_BROKER_MS);
  if (perdido) {
    Serial.println(modoUsb ? "[seguridad] sin el puente USB demasiado tiempo: bomba apagada"
                           : "[seguridad] sin broker demasiado tiempo: bomba apagada");
    fijarBomba(0);
  }
}

// ---------------------------------------------------------------------
// Muestreo (500 Hz) y armado del mensaje (cada 1 s)
// ---------------------------------------------------------------------
void tomarMuestra() {
  sumaCorrienteMv += analogReadMilliVolts(PIN_CORRIENTE) * FACTOR_DIVISOR;
  nMuestras++;

  float ax, ay, az;
  if (mpuOk && !mpuLeer(ax, ay, az)) {
    // Si el MPU deja de responder (cable flojo), se suspende para no frenar el
    // muestreo de los demás sensores; se vuelve a buscar cada 30 s.
    if (++fallasMpuSeguidas >= 10) {
      mpuOk = false;
      ultimoIntentoMpu = millis();
      Serial.println("[mpu] dejo de responder; se suspende y se reintenta en 30 s");
    }
  } else if (mpuOk) {
    fallasMpuSeguidas = 0;
    sumAx += ax; sumAy += ay; sumAz += az;
    sumAx2 += ax * ax; sumAy2 += ay * ay; sumAz2 += az * az;
    nVib++;
  }
}

void vigilarTemperatura() {
  if (millis() - ultimaPeticionTemp < 800) return;
  float t = ds18b20.getTempCByIndex(0);
  tempOk = (t != DEVICE_DISCONNECTED_C && t > -55 && t < 125);
  if (tempOk) ultimaTemperatura = t;
  ds18b20.requestTemperatures();  // la siguiente lectura estará lista en ~750 ms
  ultimaPeticionTemp = millis();
}

float redondear(float x, int decimales) {
  float f = powf(10.0f, decimales);
  return roundf(x * f) / f;
}

void agregarLectura(JsonObject lecturas, const char *nombre, float valor, const char *unidad,
                    int decimales) {
  JsonObject o = lecturas[nombre].to<JsonObject>();
  o["value"] = redondear(valor, decimales);
  o["unit"] = unidad;
}

void cerrarVentanaYPublicar() {
  unsigned long ahora = millis();
  float dt = (ahora - inicioVentanaMs) / 1000.0f;
  inicioVentanaMs = ahora;
  seq++;

  // Caudal
  noInterrupts();
  uint32_t pulsos = pulsosCaudal;
  pulsosCaudal = 0;
  interrupts();
  float caudal = (dt > 0) ? (pulsos / dt) / CAUDAL_K : 0;

  // Corriente promedio de la ventana (A)
  float corriente = NAN;
  if (nMuestras > 0) {
    float mv = sumaCorrienteMv / nMuestras;
    corriente = (mv - ceroCorrienteMv) / ACS_MV_POR_A * CORRIENTE_GANANCIA;
  }

  // Vibración: RMS de la parte variable (sin la gravedad) en m/s2
  float vibracion = NAN;
  if (nVib > 10) {
    double vx = sumAx2 / nVib - pow(sumAx / nVib, 2);
    double vy = sumAy2 / nVib - pow(sumAy / nVib, 2);
    double vz = sumAz2 / nVib - pow(sumAz / nVib, 2);
    vibracion = sqrt(max(0.0, vx) + max(0.0, vy) + max(0.0, vz));
  }

  // Mensaje JSON
  JsonDocument doc;
  doc["deviceId"] = DEVICE_ID;
  doc["runId"] = runId;
  doc["seq"] = seq;
  horaOk = horaOk || horaSincronizada();
  if (horaOk) doc["ts"] = marcaDeTiempo();

  JsonObject lecturas = doc["readings"].to<JsonObject>();
  JsonArray fallas = doc["faults"].to<JsonArray>();
  if (!isnan(corriente)) agregarLectura(lecturas, "corriente", corriente, "A", 3);
  else fallas.add("corriente");
  if (!isnan(vibracion)) agregarLectura(lecturas, "vibracion", vibracion, "m/s2", 4);
  else fallas.add("vibracion");
  if (tempOk && !isnan(ultimaTemperatura)) agregarLectura(lecturas, "temperatura", ultimaTemperatura, "C", 2);
  else fallas.add("temperatura");
  agregarLectura(lecturas, "caudal", caudal, "L/min", 3);
  // En modo USB el puente pone la hora de la laptop
  if (!horaOk && !modoUsb) fallas.add("ntp");
  if (fallas.size() == 0) doc.remove("faults");

  JsonObject meta = doc["meta"].to<JsonObject>();
  meta["pwm"] = pwmActual;
  meta["n"] = nMuestras;
  if (modoUsb) meta["via"] = "usb";
  else meta["rssi"] = WiFi.RSSI();
  meta["uptime"] = ahora / 1000;
  meta["fw"] = FW_VERSION;

  char buf[512];
  size_t len = serializeJson(doc, buf, sizeof(buf));
  bool enviado;
  if (modoUsb) {
    Serial.print("@T ");  // el puente lo publica en motor/<id>/telemetria
    Serial.write((const uint8_t *)buf, len);
    Serial.println();
    enviado = millis() - ultimoContactoPuente < 15000;  // ¿el puente está escuchando?
  } else {
    enviado = mqtt.connected() && mqtt.publish(T_TELEMETRIA.c_str(), (const uint8_t *)buf, len, false);
  }

  Serial.printf("#%lu %s | I=%.3f A  vib=%.4f m/s2  T=%.2f C  Q=%.3f L/min  pwm=%d  n=%lu  %s\n",
                (unsigned long)seq, runId.c_str(), corriente, vibracion, ultimaTemperatura, caudal,
                pwmActual, (unsigned long)nMuestras,
                enviado ? (modoUsb ? "USB ok" : "MQTT ok") : (modoUsb ? "SIN PUENTE" : "SIN ENVIO"));

  // Reiniciar acumuladores
  nMuestras = 0; sumaCorrienteMv = 0;
  nVib = 0; sumAx = sumAy = sumAz = 0; sumAx2 = sumAy2 = sumAz2 = 0;
}

// ---------------------------------------------------------------------
// Entrada por el puerto serie (115200 baudios)
//  - Del puente (modo USB):  @R {"runId":...}   @C {"pwm":200}   @H (latido)
//  - A mano, desde el Monitor Serie del Arduino IDE, para probar sin backend:
//      p200 -> PWM a 200      s -> apagar bomba      t -> calibrar cero
// Se lee sin bloquear: los caracteres se juntan hasta el fin de línea.
// ---------------------------------------------------------------------
String lineaSerial;

void procesarLineaSerial(String linea) {
  linea.trim();
  if (linea.length() == 0) return;

  if (linea.charAt(0) == '@') {
    ultimoContactoPuente = millis();
    if (linea.length() < 2) return;
    char tipo = linea.charAt(1);
    if (tipo == 'H') return;  // latido: solo confirma que el puente sigue ahí
    String json = linea.substring(2);
    json.trim();
    JsonDocument doc;
    bool vacio = json.length() == 0;
    if (!vacio && deserializeJson(doc, json.c_str())) {
      Serial.println("[usb] JSON invalido del puente");
      return;
    }
    if (tipo == 'R') procesarCorrida(doc, vacio);
    else if (tipo == 'C') procesarControl(doc);
    return;
  }

  char c = linea.charAt(0);
  if (c == 'p') fijarBomba(linea.substring(1).toInt());
  else if (c == 's') fijarBomba(0);
  else if (c == 't') calibrarCeroCorriente();
  else Serial.println("Comandos: p<0-255>  s  t");
}

void leerSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n') {
      procesarLineaSerial(lineaSerial);
      lineaSerial = "";
    } else if (c != '\r' && lineaSerial.length() < 400) {
      lineaSerial += c;
    }
  }
}

// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.printf("\n=== Bomba ESP32 %s | dispositivo %s ===\n", FW_VERSION, DEVICE_ID);

  // Bomba apagada desde el arranque
  pwmIniciar();
  fijarBomba(0);

  // Sensores
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_CORRIENTE, ADC_11db);  // rango hasta ~3.1 V
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000);
  Wire.setTimeOut(5);  // ms: con el bus mal conectado, cada intento se rinde rápido
  escanearI2C();       // escaneo completo solo al arrancar (diagnóstico)
  mpuOk = mpuIniciar();
  Serial.printf("[mpu] %s\n", mpuOk ? "ok" : "NO RESPONDE (revisa SDA/SCL/VCC); se reintenta cada 30 s");
  ultimoIntentoMpu = millis();

  ds18b20.begin();
  ds18b20.setResolution(12);
  ds18b20.setWaitForConversion(false);
  ds18b20.requestTemperatures();
  ultimaPeticionTemp = millis();
  Serial.printf("[ds18b20] sensores encontrados: %d\n", ds18b20.getDeviceCount());

  pinMode(PIN_CAUDAL, INPUT);  // el divisor ya fija el nivel; no usar pull-up interno
  attachInterrupt(digitalPinToInterrupt(PIN_CAUDAL), isrCaudal, FALLING);

  if (modoUsb) {
    // Modo cable: sin WiFi (menos consumo y menos ruido en el ACS712)
    WiFi.mode(WIFI_OFF);
    Serial.println("[usb] modo cable: los datos salen por este puerto hacia el puente");
    calibrarCeroCorriente();
    ultimoContactoPuente = millis();
    publicarEstado(true);
    inicioVentanaMs = millis();
    ultimaMuestraUs = micros();
    return;
  }

  // Red y hora
  conectarWifi();
  configTime(0, 0, NTP_SERVER_1, NTP_SERVER_2);
  unsigned long t0 = millis();
  while (!horaSincronizada() && millis() - t0 < 10000) delay(200);
  horaOk = horaSincronizada();
  Serial.printf("[ntp] %s\n", horaOk ? marcaDeTiempo().c_str() : "sin hora (se reintenta)");

  // El cero del ACS712 se calibra con el WiFi ya encendido, porque el
  // consumo del radio cambia ligeramente el voltaje y desplaza la lectura.
  delay(500);
  calibrarCeroCorriente();

  // Broker
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(alRecibirMensaje);
  mqtt.setBufferSize(768);
  mqtt.setKeepAlive(10);
  mqtt.setSocketTimeout(3);
  ultimoBrokerOk = millis();

  inicioVentanaMs = millis();
  ultimaMuestraUs = micros();
}

void loop() {
  unsigned long ahoraUs = micros();
  if (ahoraUs - ultimaMuestraUs >= PERIODO_MUESTREO_US) {
    ultimaMuestraUs += PERIODO_MUESTREO_US;
    // Si nos atrasamos mucho (p. ej. al reconectar), no intentamos "recuperar" muestras
    if (ahoraUs - ultimaMuestraUs > 50000) ultimaMuestraUs = ahoraUs;
    tomarMuestra();
  }

  if (millis() - inicioVentanaMs >= PERIODO_PUBLICACION_MS) cerrarVentanaYPublicar();

  vigilarTemperatura();
  vigilarMpu();
  if (!modoUsb) {
    vigilarWifi();
    vigilarMqtt();
  }
  vigilarFailsafe();
  leerSerial();
}
