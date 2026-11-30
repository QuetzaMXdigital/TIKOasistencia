// ============================================================================
// ECOSISTEMA QUETZA - CONTROL DE ASISTENCIA PYME
// Archivo: js/worker-ui.js
// Descripción: Lógica diaria del empleado (retardos, comidas, extras y offline)
// ============================================================================

import { supabase, PARAMETROS_OPERACION, obtenerPerfilOperativo } from './config.js';
import { obtenerSesionLocalEmpleado, firmarChecadaConHuella } from './crypto-auth.js';
import { obtenerUbicacionActual, evaluarGeocerca } from './geo-engine.js';
import {
    obtenerMarcaTiempoConfiable,
    sincronizarAnclaTiempo,
    encolarChecadaOffline,
    contarPendientesOffline,
    iniciarAutoSincronizacion
} from './offline-queue.js';

const ETIQUETAS_BOTON = {
    ENTRADA: 'MARCAR ENTRADA',
    SALIDA_COMIDA: 'SALIR A COMER',
    REGRESO_COMIDA: 'REGRESAR DE COMIDA',
    SALIDA: 'MARCAR SALIDA'
};

const COLORES_BOTON = {
    ENTRADA: 'bg-tikoCyan hover:brightness-105 text-tikoNavy shadow-tikoCyan/30',
    SALIDA_COMIDA: 'bg-tikoOrange hover:brightness-105 text-tikoNavy shadow-tikoOrange/30',
    REGRESO_COMIDA: 'bg-tikoNavy hover:opacity-95 text-white shadow-tikoNavy/25',
    SALIDA: 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-500/25'
};

let sesion = null;
let perfil = null;
let eventoSeleccionado = 'ENTRADA';

// --- Utilidades de tiempo y estado diario ---

function hoyClaveLocal() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function obtenerEstadoJornadaHoy() {
    try {
        const raw = localStorage.getItem(PARAMETROS_OPERACION.storageJornadaKey);
        if (!raw) return { fecha: hoyClaveLocal(), eventos: {} };
        const parsed = JSON.parse(raw);
        if (parsed.fecha !== hoyClaveLocal()) {
            return { fecha: hoyClaveLocal(), eventos: {} };
        }
        return parsed;
    } catch (_) {
        return { fecha: hoyClaveLocal(), eventos: {} };
    }
}

function guardarEventoJornadaHoy(tipoEvento, horaTexto) {
    const estado = obtenerEstadoJornadaHoy();
    estado.eventos[tipoEvento] = horaTexto;
    localStorage.setItem(PARAMETROS_OPERACION.storageJornadaKey, JSON.stringify(estado));
    renderizarProgresoJornada();
}

function sugerirSiguienteEvento() {
    const { eventos } = obtenerEstadoJornadaHoy();
    const usaComida = perfil?.turno?.requiere_comida ?? true;

    if (!eventos.ENTRADA) return 'ENTRADA';
    if (usaComida && !eventos.SALIDA_COMIDA) return 'SALIDA_COMIDA';
    if (usaComida && !eventos.REGRESO_COMIDA) return 'REGRESO_COMIDA';
    return 'SALIDA';
}

function horaTextoAMinutos(horaStr) {
    const [hh = '0', mm = '0'] = (horaStr || '00:00').split(':');
    return Number(hh) * 60 + Number(mm);
}

function calcularRetardoYExtrasActuales() {
    const ahora = new Date();
    const minutosActuales = ahora.getHours() * 60 + ahora.getMinutes();

    const minEntrada = horaTextoAMinutos(perfil.turno.hora_entrada);
    const tolerancia = Number(perfil.turno.tolerancia_minutos ?? 10);
    const minSalida = horaTextoAMinutos(perfil.turno.hora_salida);

    let minutosRetardo = 0;
    if (eventoSeleccionado === 'ENTRADA' && minutosActuales > minEntrada + tolerancia) {
        minutosRetardo = minutosActuales - minEntrada;
    }

    let minutosExcedentes = 0;
    if (eventoSeleccionado === 'SALIDA' && minutosActuales > minSalida) {
        minutosExcedentes = minutosActuales - minSalida;
    }

    return { minutosRetardo, minutosExcedentes };
}

// --- Renderizado de interfaz ---

function renderizarProgresoJornada() {
    const { eventos } = obtenerEstadoJornadaHoy();
    const tipos = ['ENTRADA', 'SALIDA_COMIDA', 'REGRESO_COMIDA', 'SALIDA'];

    tipos.forEach(tipo => {
        const el = document.getElementById(`step-${tipo}`);
        if (!el) return;
        if (eventos[tipo]) {
            el.className = 'p-2 rounded-xl bg-tikoCyan/15 text-tikoNavy font-extrabold border border-tikoCyan/40';
            el.textContent = eventos[tipo];
        }
    });
}

function actualizarPanelesCondicionales() {
    const { minutosRetardo, minutosExcedentes } = calcularRetardoYExtrasActuales();

    const cajaRetardo = document.getElementById('caja-retardo');
    const cajaExtra = document.getElementById('caja-extra');
    const cajaRuta = document.getElementById('caja-ruta');

    // 1. Panel de retardo obligatorio
    if (eventoSeleccionado === 'ENTRADA' && minutosRetardo > 0) {
        document.getElementById('badge-minutos-retardo').textContent = `+${minutosRetardo} min`;
        cajaRetardo.classList.remove('hidden');
    } else {
        cajaRetardo.classList.add('hidden');
    }

    // 2. Panel de horas extra al salir
    if (eventoSeleccionado === 'SALIDA' && minutosExcedentes >= PARAMETROS_OPERACION.umbralMinutosExtra) {
        document.getElementById('badge-minutos-extra').textContent = `+${minutosExcedentes} min`;
        cajaExtra.classList.remove('hidden');
    } else {
        cajaExtra.classList.add('hidden');
    }

    // 3. Panel de folio Quetza GEO para personal en ruta
    if (perfil.modalidad_trabajo === 'RUTA') {
        cajaRuta.classList.remove('hidden');
    } else {
        cajaRuta.classList.add('hidden');
    }
}

function aplicarEventoEnBoton(tipoEvento) {
    eventoSeleccionado = tipoEvento;
    const btn = document.getElementById('btn-checar-principal');
    const select = document.getElementById('select-evento-manual');

    btn.textContent = ETIQUETAS_BOTON[tipoEvento] || 'MARCAR ASISTENCIA';
    btn.className = `w-full min-h-[68px] py-4 px-6 rounded-2xl font-extrabold text-lg transition shadow-xl active:scale-[0.99] ${COLORES_BOTON[tipoEvento]}`;
    select.value = tipoEvento;

    actualizarPanelesCondicionales();
}

function mostrarAlerta(texto, tipo = 'error') {
    const el = document.getElementById('alerta-checador');
    const estilos = {
        error: 'bg-rose-950/70 border border-rose-800 text-rose-200',
        info: 'bg-slate-800 border border-slate-700 text-slate-200',
        ok: 'bg-emerald-950/70 border border-emerald-800 text-emerald-200'
    };
    el.textContent = texto;
    el.className = `rounded-xl p-3.5 text-xs font-medium ${estilos[tipo] || estilos.info}`;
    el.classList.remove('hidden');
}

function actualizarBadgeRed() {
    const badge = document.getElementById('badge-red');
    if (navigator.onLine) {
        badge.textContent = 'En línea';
        badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
    } else {
        badge.textContent = 'Sin señal (Offline)';
        badge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30';
    }
}

function actualizarBadgePendientes(total) {
    const badge = document.getElementById('badge-pendientes');
    if (total > 0) {
        badge.textContent = `${total} por subir`;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

// --- Flujo principal de ejecución de checada ---

async function ejecutarChecada() {
    const btn = document.getElementById('btn-checar-principal');
    document.getElementById('alerta-checador').classList.add('hidden');

    const { minutosRetardo, minutosExcedentes } = calcularRetardoYExtrasActuales();
    const notaRetardo = document.getElementById('input-nota-retardo').value.trim();
    const autorizadoRetardo = document.getElementById('input-autorizo-retardo').value.trim() || null;

    // Validación 1: Mensaje obligatorio en retardos
    if (eventoSeleccionado === 'ENTRADA' && minutosRetardo > 0 && notaRetardo.length < 4) {
        mostrarAlerta('Escribe brevemente el motivo de tu retardo antes de checar entrada.', 'error');
        document.getElementById('input-nota-retardo').focus();
        return;
    }

    // Validación 2: Horas extra
    const solicitaExtra = document.getElementById('chk-solicitar-extra').checked;
    const motivoExtra = document.getElementById('input-motivo-extra').value.trim();
    const autorizadoExtra = document.getElementById('input-autorizo-extra').value.trim();

    let estatusHoraExtra = 'NO_APLICA';
    if (eventoSeleccionado === 'SALIDA' && minutosExcedentes >= PARAMETROS_OPERACION.umbralMinutosExtra) {
        if (solicitaExtra) {
            if (motivoExtra.length < 4 || autorizadoExtra.length < 2) {
                mostrarAlerta('Indica qué actividad realizaste y quién autorizó las horas extra.', 'error');
                return;
            }
            estatusHoraExtra = 'PENDIENTE_VALIDACION';
        }
    }

    const quetzaGeoRef = document.getElementById('input-quetza-geo').value.trim() || null;

    btn.disabled = true;
    btn.classList.add('opacity-60');
    mostrarAlerta('Obteniendo ubicación GPS y preparando validación biométrica...', 'info');

    try {
        // 1. Reloj verificado anti-manipulación
        const tiempo = obtenerMarcaTiempoConfiable();

        // 2. Ubicación puntual y validación de geocerca
        const gps = await obtenerUbicacionActual();
        const evalGeo = evaluarGeocerca({
            modalidadTrabajo: perfil.modalidad_trabajo,
            sucursal: perfil.sucursal,
            gpsActual: gps,
            quetzaGeoRef,
            precisionMaximaMetros: PARAMETROS_OPERACION.precisionGpsMaximaMetros
        });

        if (!evalGeo.permitido) {
            throw new Error(evalGeo.mensaje);
        }

        // 3. Firma criptográfica con huella del teléfono (WebAuthn)
        const resumenFirma = `${sesion.empleadoId}|${eventoSeleccionado}|${tiempo.isoDispositivo}|${gps.latitud},${gps.longitud}`;
        const firma = await firmarChecadaConHuella(resumenFirma);

        const payloadRpc = {
            p_credential_id: firma.credentialId,
            p_tipo_evento: eventoSeleccionado,
            p_fecha_hora_dispositivo: tiempo.isoDispositivo,
            p_es_offline: tiempo.esOffline,
            p_minutos_retardo: minutosRetardo,
            p_nota_obligatoria: minutosRetardo > 0 ? notaRetardo : null,
            p_autorizado_por: minutosRetardo > 0 ? autorizadoRetardo : (solicitaExtra ? autorizadoExtra : null),
            p_minutos_excedentes: minutosExcedentes,
            p_estatus_hora_extra: estatusHoraExtra,
            p_motivo_hora_extra: solicitaExtra ? motivoExtra : null,
            p_latitud: gps.latitud,
            p_longitud: gps.longitud,
            p_precision_gps_metros: gps.precisionMetros,
            p_dentro_geocerca: evalGeo.dentroGeocerca,
            p_quetza_geo_ref: quetzaGeoRef,
            p_firma_webauthn: firma.firmaWebAuthn
        };

        let guardadoOffline = false;
        let hashConfirmacion = 'PENDIENTE_SINCRONIZACION_OFFLINE';

        // 4. Envío a Supabase o guardado en cola offline IndexedDB
        if (navigator.onLine) {
            try {
                const { data, error } = await supabase.rpc('rpc_registrar_checada', payloadRpc);
                if (error) throw error;

                if (data?.fecha_hora_servidor) {
                    sincronizarAnclaTiempo(data.fecha_hora_servidor);
                }
                hashConfirmacion = data?.hash_integridad || hashConfirmacion;
            } catch (netErr) {
                // Si el error es de negocio (baja/revocación), detener; si es de red, encolar offline
                const msg = (netErr?.message || '').toLowerCase();
                if (msg.includes('no autorizado') || msg.includes('dado de baja') || msg.includes('suspendida')) {
                    throw new Error(netErr.message);
                }
                await encolarChecadaOffline(payloadRpc);
                guardadoOffline = true;
            }
        } else {
            await encolarChecadaOffline(payloadRpc);
            guardadoOffline = true;
        }

        // 5. Actualizar interfaz, comprobante y siguiente paso sugerido
        const horaCorta = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
        guardarEventoJornadaHoy(eventoSeleccionado, horaCorta);

        document.getElementById('alerta-checador').classList.add('hidden');
        document.getElementById('comp-titulo').textContent = guardadoOffline
            ? 'Guardado en teléfono (se subirá al volver internet)'
            : `${ETIQUETAS_BOTON[eventoSeleccionado]} registrado`;
        document.getElementById('comp-hora').textContent = horaCorta;
        document.getElementById('comp-ubicacion').textContent = evalGeo.mensaje;
        document.getElementById('comp-hash').textContent = `Sello SHA-256: ${hashConfirmacion}`;
        document.getElementById('tarjeta-comprobante').classList.remove('hidden');

        // Limpiar campos temporales
        document.getElementById('input-nota-retardo').value = '';
        document.getElementById('input-motivo-extra').value = '';
        document.getElementById('chk-solicitar-extra').checked = false;
        document.getElementById('campos-extra-detalle').classList.add('hidden');

        actualizarBadgePendientes(await contarPendientesOffline());
        aplicarEventoEnBoton(sugerirSiguienteEvento());
    } catch (err) {
        mostrarAlerta(err.message || 'No se pudo completar el registro.', 'error');
    } finally {
        btn.disabled = false;
        btn.classList.remove('opacity-60');
    }
}

// --- Inicialización al abrir la página ---

function iniciarApp() {
    sesion = obtenerSesionLocalEmpleado();
    perfil = obtenerPerfilOperativo();

    if (!sesion || !perfil) {
        document.getElementById('vista-sin-vincular').classList.remove('hidden');
        return;
    }

    document.getElementById('vista-checador').classList.remove('hidden');
    document.getElementById('hdr-empresa').textContent = perfil.empresa_nombre;
    document.getElementById('lbl-trabajador').textContent = perfil.nombre_completo;
    document.getElementById('lbl-turno-info').textContent =
        `${perfil.turno.nombre} (${perfil.turno.hora_entrada.slice(0, 5)} - ${perfil.turno.hora_salida.slice(0, 5)})`;

    // Reloj en vivo cada segundo
    const actualizarReloj = () => {
        const ahora = new Date();
        document.getElementById('reloj-vivo').textContent = ahora.toLocaleTimeString('es-MX', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        });
        document.getElementById('fecha-viva').textContent = ahora.toLocaleDateString('es-MX', {
            weekday: 'long',
            day: 'numeric',
            month: 'long'
        });
    };
    actualizarReloj();
    setInterval(actualizarReloj, 1000);

    // Monitoreo de red y sincronización automática
    actualizarBadgeRed();
    window.addEventListener('online', actualizarBadgeRed);
    window.addEventListener('offline', actualizarBadgeRed);
    iniciarAutoSincronizacion(supabase, ({ pendientes }) => {
        actualizarBadgePendientes(pendientes);
    });

    // Eventos de interfaz
    document.getElementById('select-evento-manual').addEventListener('change', e => {
        aplicarEventoEnBoton(e.target.value);
    });

    document.getElementById('chk-solicitar-extra').addEventListener('change', e => {
        const detalle = document.getElementById('campos-extra-detalle');
        if (e.target.checked) {
            detalle.classList.remove('hidden');
        } else {
            detalle.classList.add('hidden');
        }
    });

    document.getElementById('btn-checar-principal').addEventListener('click', ejecutarChecada);

    renderizarProgresoJornada();
    aplicarEventoEnBoton(sugerirSiguienteEvento());
}
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
}
iniciarApp();