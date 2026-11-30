// ============================================================================
// ECOSISTEMA QUETZA - CONTROL DE ASISTENCIA PYME
// Archivo: js/offline-queue.js
// Descripción: Persistencia IndexedDB sin internet + reloj interno anti-trampas
// ============================================================================

const DB_NAME = 'quetza_asistencia_offline_db';
const DB_VERSION = 1;
const STORE_NAME = 'cola_checadas';
const CLOCK_ANCHOR_KEY = 'quetza_clock_anchor_v1';

// ----------------------------------------------------------------------------
// 1. RELOJ ANTI-TRAMPAS (Detecta cambios manuales de hora en Android/iOS)
// ----------------------------------------------------------------------------

/**
 * Calibra el reloj local cada vez que el servidor devuelve su hora atómica.
 */
export function sincronizarAnclaTiempo(serverIsoString) {
    if (!serverIsoString) return;
    const serverMs = new Date(serverIsoString).getTime();
    if (Number.isNaN(serverMs)) return;

    const ancla = {
        serverMs,
        wallMs: Date.now(),
        perfMs: performance.now(),
        maxTiempoVistoMs: serverMs
    };
    localStorage.setItem(CLOCK_ANCHOR_KEY, JSON.stringify(ancla));
}

/**
 * Obtiene la marca de tiempo verificada y detecta si atrasaron el reloj del celular.
 */
export function obtenerMarcaTiempoConfiable() {
    const ahoraWallMs = Date.now();
    const ahoraPerfMs = performance.now();
    const esOffline = !navigator.onLine;

    let sospechaManipulacion = false;
    let tiempoCalculadoMs = ahoraWallMs;

    try {
        const raw = localStorage.getItem(CLOCK_ANCHOR_KEY);
        if (raw) {
            const ancla = JSON.parse(raw);

            // Si estamos en la misma sesión sin reinicio, performance.now() es inalterable
            if (ahoraPerfMs >= ancla.perfMs) {
                const transcurridoReal = ahoraPerfMs - ancla.perfMs;
                const estimadoPorPerf = ancla.serverMs + transcurridoReal;

                // Desfase mayor a 30 segundos entre el reloj del teléfono y el contador interno
                if (Math.abs(ahoraWallMs - estimadoPorPerf) > 30000) {
                    sospechaManipulacion = true;
                    tiempoCalculadoMs = estimadoPorPerf;
                }
            } else if (ahoraWallMs + 15000 < ancla.maxTiempoVistoMs) {
                // El usuario atrasó el reloj manual a una fecha anterior a la última conocida
                sospechaManipulacion = true;
                tiempoCalculadoMs = ancla.maxTiempoVistoMs;
            }

            // Actualizar techo máximo de tiempo visto para bloquear retrocesos futuros
            ancla.maxTiempoVistoMs = Math.max(ancla.maxTiempoVistoMs || 0, tiempoCalculadoMs);
            localStorage.setItem(CLOCK_ANCHOR_KEY, JSON.stringify(ancla));
        } else {
            localStorage.setItem(CLOCK_ANCHOR_KEY, JSON.stringify({
                serverMs: ahoraWallMs,
                wallMs: ahoraWallMs,
                perfMs: ahoraPerfMs,
                maxTiempoVistoMs: ahoraWallMs
            }));
        }
    } catch (_) {
        // Fallback seguro si el almacenamiento local está restringido
    }

    return {
        isoDispositivo: new Date(tiempoCalculadoMs).toISOString(),
        esOffline,
        sospechaManipulacion
    };
}

// ----------------------------------------------------------------------------
// 2. COLA PERSISTENTE EN INDEXEDDB
// ----------------------------------------------------------------------------

function abrirBaseLocal() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = event => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, {
                    keyPath: 'idLocal',
                    autoIncrement: true
                });
                store.createIndex('creadoEn', 'creadoEn', { unique: false });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/**
 * Guarda una checada firmada en el teléfono cuando no hay conexión a internet.
 */
export async function encolarChecadaOffline(payloadRpc) {
    const db = await abrirBaseLocal();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);

        const registro = {
            payload: { ...payloadRpc, p_es_offline: true },
            creadoEn: new Date().toISOString(),
            intentos: 0,
            ultimoError: null
        };

        const req = store.add(registro);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Devuelve cuántos registros están esperando señal para subir a la nube.
 */
export async function contarPendientesOffline() {
    const db = await abrirBaseLocal();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function obtenerTodosPendientes() {
    const db = await abrirBaseLocal();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
}

async function eliminarDeCola(idLocal) {
    const db = await abrirBaseLocal();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(idLocal);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
}

/**
 * Envía en orden cronológico todas las checadas acumuladas sin internet.
 */
export async function procesarColaPendiente(supabaseClient) {
    if (!navigator.onLine) {
        return { sincronizados: 0, pendientes: await contarPendientesOffline() };
    }

    const pendientes = await obtenerTodosPendientes();
    let sincronizados = 0;

    for (const item of pendientes) {
        try {
            const { data, error } = await supabaseClient.rpc('rpc_registrar_checada', item.payload);

            if (error) {
                // Si el servidor rechaza por regla definitiva (baja o credencial revocada), depurar
                const msg = (error.message || '').toLowerCase();
                if (msg.includes('no autorizado') || msg.includes('dado de baja')) {
                    await eliminarDeCola(item.idLocal);
                }
                continue;
            }

            if (data && data.fecha_hora_servidor) {
                sincronizarAnclaTiempo(data.fecha_hora_servidor);
            }

            await eliminarDeCola(item.idLocal);
            sincronizados++;
        } catch (_) {
            // Se interrumpió la red a mitad del envío; se reintentará en el próximo ciclo
            break;
        }
    }

    const restantes = await contarPendientesOffline();
    return { sincronizados, pendientes: restantes };
}

/**
 * Activa el listener automático cuando el teléfono recupera Wi-Fi o datos móviles.
 */
export function iniciarAutoSincronizacion(supabaseClient, onEstadoCambio) {
    const ejecutar = async () => {
        const resultado = await procesarColaPendiente(supabaseClient);
        if (typeof onEstadoCambio === 'function') {
            onEstadoCambio(resultado);
        }
    };

    window.addEventListener('online', ejecutar);

    // Barrido preventivo cada 30 segundos si hay señal
    const intervalId = setInterval(() => {
        if (navigator.onLine) ejecutar();
    }, 30000);

    // Ejecución inicial al abrir la pantalla
    if (navigator.onLine) ejecutar();

    return () => {
        window.removeEventListener('online', ejecutar);
        clearInterval(intervalId);
    };
}