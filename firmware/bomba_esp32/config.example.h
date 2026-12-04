// =====================================================================
//  Configuración del firmware de la bomba (plantilla)
//
//  1. Copia este archivo en la misma carpeta con el nombre: config.h
//  2. Llena tus datos de WiFi y del broker.
//  3. NO subas config.h a GitHub (ya está en .gitignore).
// =====================================================================
#pragma once

// ---------- Forma de conexión ----------
// 1 = por cable USB (recomendado): en la laptop corre "npm run puente".
//     Con este modo los datos de WiFi y del broker de abajo NO se usan.
// 0 = por WiFi: el ESP32 se conecta directo al broker MQTT.
#define MODO_USB 1

// ---------- Red WiFi (2.4 GHz; el ESP32 no se conecta a 5 GHz) ----------
#define WIFI_SSID "NOMBRE_DE_TU_WIFI"
#define WIFI_PASS "CONTRASENA_DE_TU_WIFI"

// ---------- Broker MQTT (Mosquitto corriendo en la laptop) ----------
// IP de la laptop en la red local (en Windows: ipconfig; en Linux/Mac: ip a / ifconfig)
#define MQTT_HOST "192.168.1.50"
#define MQTT_PORT 1883
#define MQTT_USER "bomba01"
#define MQTT_PASS "CAMBIA_ESTA_CONTRASENA"

// Identificador del dispositivo: forma parte de los temas motor/<id>/...
#define DEVICE_ID "bomba01"

// ---------- Hora (NTP) ----------
// Las marcas de tiempo se envían en UTC (ISO 8601 con "Z").
#define NTP_SERVER_1 "pool.ntp.org"
#define NTP_SERVER_2 "time.google.com"

// ---------- Pines (según el diagrama de la protoboard) ----------
#define PIN_CORRIENTE 34   // ACS712 OUT -> divisor 4.7k/4.7k -> GPIO34 (ADC1)
#define PIN_CAUDAL    27   // YF-S201 amarillo -> divisor 4.7k/4.7k -> GPIO27
#define PIN_TEMP      4    // DS18B20 amarillo (pull-up 4.7k a 3.3 V)
#define PIN_SDA       21   // MPU6050 SDA
#define PIN_SCL       22   // MPU6050 SCL
#define PIN_BOMBA     25   // SIG del módulo MOSFET (PWM)

// ---------- Calibración ----------
// ACS712 de 5 A: 185 mV por amperio (20 A: 100; 30 A: 66).
#define ACS_MV_POR_A 185.0f
// Factor del divisor de voltaje: dos resistencias iguales = 2.0
#define FACTOR_DIVISOR 2.0f
// YF-S201: frecuencia (Hz) = K x caudal (L/min). Hoja de datos: K = 7.5.
// Ajústalo midiendo litros reales con un recipiente graduado.
#define CAUDAL_K 7.5f
// Ajuste fino de la corriente (multiplicador) tras comparar con el multímetro.
#define CORRIENTE_GANANCIA 1.0f

// ---------- Tiempos ----------
#define PERIODO_PUBLICACION_MS 1000   // 1 mensaje de telemetría por segundo
#define PERIODO_MUESTREO_US    2000   // 500 muestras por segundo (corriente y vibración)
#define PWM_FRECUENCIA_HZ      1000
#define PWM_RESOLUCION_BITS    8      // valores de 0 a 255

// Seguridad: si se pierde el broker con la bomba encendida durante este
// tiempo, el ESP32 apaga la bomba por su cuenta.
#define FAILSAFE_SIN_BROKER_MS 30000
