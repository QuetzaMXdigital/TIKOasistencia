// ============================================================================
// ECOSISTEMA QUETZA - CONTROL DE ASISTENCIA PYME
// Archivo: js/config.js
// Descripción: Cliente Supabase y persistencia local de turno y geocerca
// ============================================================================

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// Reemplaza estos dos valores con las credenciales de tu proyecto en Supabase
export const SUPABASE_URL = 'https://eyqucwwaiywyvmveqtwm.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_WsvfF6Chafao248Zkutyqg_lBdm_U4u';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        persistSession: true,
        autoRefreshToken: true
    }
});

export const PARAMETROS_OPERACION = {
    precisionGpsMaximaMetros: 75,
    umbralMinutosExtra: 15, // Minutos después de hora_salida para activar aviso de tiempo extra
    storagePerfilKey: 'quetza_perfil_operativo_v1',
    storageJornadaKey: 'quetza_jornada_actual_v1'
};

/**
 * Guarda la configuración de turno y sucursal en el teléfono tras el registro.
 */
export function guardarPerfilOperativo(datosInvitacion) {
    const perfil = {
        empleado_id: datosInvitacion.empleado_id,
        empresa_id: datosInvitacion.empresa_id,
        nombre_completo: datosInvitacion.nombre_completo,
        empresa_nombre: datosInvitacion.empresa_nombre,
        modalidad_trabajo: datosInvitacion.modalidad_trabajo || 'FIJO',
        turno: {
            nombre: datosInvitacion.turno_nombre || 'Turno General',
            hora_entrada: datosInvitacion.hora_entrada || '09:00:00',
            hora_salida: datosInvitacion.hora_salida || '18:00:00',
            tolerancia_minutos: Number(datosInvitacion.tolerancia_minutos ?? 10),
            requiere_comida: Boolean(datosInvitacion.requiere_comida ?? true)
        },
        sucursal: {
            nombre: datosInvitacion.sucursal_nombre || 'Matriz',
            latitud: datosInvitacion.latitud != null ? Number(datosInvitacion.latitud) : null,
            longitud: datosInvitacion.longitud != null ? Number(datosInvitacion.longitud) : null,
            radio_metros: Number(datosInvitacion.radio_metros || 40),
            permite_ruta: Boolean(datosInvitacion.permite_ruta)
        }
    };

    localStorage.setItem(PARAMETROS_OPERACION.storagePerfilKey, JSON.stringify(perfil));
    return perfil;
}

/**
 * Recupera el perfil operativo guardado localmente.
 */
export function obtenerPerfilOperativo() {
    try {
        const raw = localStorage.getItem(PARAMETROS_OPERACION.storagePerfilKey);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}