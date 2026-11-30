// ============================================================================
// ECOSISTEMA QUETZA - CONTROL DE ASISTENCIA PYME
// Archivo: js/geo-engine.js
// Descripción: Cálculo de geocerca Haversine, filtro de precisión y modo ruta
// ============================================================================

const RADIO_TIERRA_METROS = 6371000;

/**
 * Calcula la distancia en metros entre dos coordenadas GPS (Fórmula Haversine).
 */
export function calcularDistanciaMetros(lat1, lon1, lat2, lon2) {
    const toRad = grados => (grados * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((RADIO_TIERRA_METROS * c).toFixed(2));
}

/**
 * Captura coordenadas GPS frescas únicamente en el segundo en que el trabajador checa.
 */
export function obtenerUbicacionActual({ timeoutMs = 12000 } = {}) {
    return new Promise((resolve, reject) => {
        if (!('geolocation' in navigator)) {
            reject(new Error('Este dispositivo no cuenta con sensor GPS disponible.'));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            posicion => {
                const { latitude, longitude, accuracy } = posicion.coords;

                if (latitude === 0 && longitude === 0) {
                    reject(new Error('Lectura GPS inválida (0,0). Activa la ubicación de alta precisión.'));
                    return;
                }

                resolve({
                    latitud: Number(latitude.toFixed(7)),
                    longitud: Number(longitude.toFixed(7)),
                    precisionMetros: Number(accuracy.toFixed(2)),
                    timestampGps: posicion.timestamp
                });
            },
            error => {
                switch (error.code) {
                    case error.PERMISSION_DENIED:
                        reject(new Error('Permiso de ubicación denegado. Habilítalo para registrar asistencia.'));
                        break;
                    case error.POSITION_UNAVAILABLE:
                        reject(new Error('Señal GPS no disponible. Acércate a una ventana o zona abierta.'));
                        break;
                    case error.TIMEOUT:
                        reject(new Error('Tiempo de espera agotado al obtener GPS. Intenta nuevamente.'));
                        break;
                    default:
                        reject(new Error('Error desconocido al consultar la ubicación.'));
                }
            },
            {
                enableHighAccuracy: true, // Fuerza GPS satelital sobre triangulación Wi-Fi/antena
                timeout: timeoutMs,
                maximumAge: 0             // Prohíbe usar ubicaciones guardadas en caché
            }
        );
    });
}

/**
 * Evalúa si la checada cumple con el perímetro del negocio o las reglas de ruta.
 */
export function evaluarGeocerca({
    modalidadTrabajo,
    sucursal,
    gpsActual,
    quetzaGeoRef = null,
    precisionMaximaMetros = 75
}) {
    // 1. Validar calidad de señal GPS (evita saltos por antenas de telefonía)
    if (gpsActual.precisionMetros > precisionMaximaMetros) {
        return {
            permitido: false,
            dentroGeocerca: false,
            distanciaMetros: null,
            mensaje: `Señal GPS imprecisa (±${Math.round(gpsActual.precisionMetros)} m). Acércate a la entrada y reintenta.`
        };
    }

    // 2. Empleados en campo / ruta (integración con evidencia Quetza GEO)
    if (modalidadTrabajo === 'RUTA') {
        const tieneRespaldoGeo = Boolean(quetzaGeoRef && quetzaGeoRef.trim().length >= 8);
        return {
            permitido: true,
            dentroGeocerca: true,
            distanciaMetros: null,
            mensaje: tieneRespaldoGeo
                ? 'Ubicación en ruta validada con folio Quetza GEO.'
                : 'Ubicación GPS registrada en modalidad ruta.'
        };
    }

    // 3. Empleados en sucursal fija
    if (!sucursal || sucursal.latitud == null || sucursal.longitud == null) {
        return {
            permitido: true,
            dentroGeocerca: true,
            distanciaMetros: 0,
            mensaje: 'Sucursal sin geocerca estricta configurada.'
        };
    }

    const radioPermitido = Number(sucursal.radio_metros || 40);
    const distancia = calcularDistanciaMetros(
        gpsActual.latitud,
        gpsActual.longitud,
        Number(sucursal.latitud),
        Number(sucursal.longitud)
    );

    // Compensación leve por margen de error físico del chip GPS (hasta 10 m)
    const margenToleranciaChip = Math.min(gpsActual.precisionMetros * 0.25, 10);
    const dentro = distancia <= (radioPermitido + margenToleranciaChip);

    return {
        permitido: dentro,
        dentroGeocerca: dentro,
        distanciaMetros: distancia,
        mensaje: dentro
            ? `Dentro de sucursal (${Math.round(distancia)} m del punto).`
            : `Fuera de rango: estás a ${Math.round(distancia)} m (máximo permitido: ${radioPermitido} m).`
    };
}
