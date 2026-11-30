// ============================================================================
// TIKO - TU ASISTENCIA, EN ORDEN
// Archivo: js/admin-dashboard.js
// Descripción: Lógica del tablero operativo de 30 segundos del dueño/RH
// ============================================================================

import { exportarCorteExcel } from './payroll-export.js';
import { supabase } from './config.js';

let usuarioActual = null;
let empresaActual = null;
let sucursales = [];
let turnos = [];
let empleados = [];
let checadasHoy = [];
let incidenciasHoy = [];
let horasExtraPendientes = [];
let filtroHoy = 'TODOS';
let modoAuth = 'LOGIN'; // 'LOGIN' | 'SIGNUP'

// --- Utilidades de fecha local (evita desfases UTC en horario de México) ---

function rangoHoyLocalISO() {
    const ahora = new Date();
    const inicio = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 0, 0, 0, 0);
    const fin = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 23, 59, 59, 999);
    const fechaDateSQL = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`;
    return {
        inicioISO: inicio.toISOString(),
        finISO: fin.toISOString(),
        fechaDateSQL
    };
}

function formatearHoraCorta(isoString) {
    if (!isoString) return '-';
    return new Date(isoString).toLocaleTimeString('es-MX', {
        hour: '2-digit',
        minute: '2-digit'
    });
}

function construirUrlInvitacion(token) {
    const base = window.location.href.substring(0, window.location.href.lastIndexOf('/'));
    return `${base}/registro.html?token=${token}`;
}

function normalizarTelefonoMexico(telRaw) {
    const digitos = (telRaw || '').replace(/\D/g, '');
    if (digitos.length === 10) return `52${digitos}`;
    return digitos;
}

// ============================================================================
// 1. AUTENTICACIÓN Y ARRANQUE DE VISTAS
// ============================================================================

function mostrarVista(idVista) {
    ['vista-auth', 'vista-onboarding', 'vista-dashboard'].forEach(id => {
        document.getElementById(id).classList.add('hidden');
    });
    document.getElementById(idVista).classList.remove('hidden');
}

async function verificarSesion() {
    const { data: { session } } = await supabase.auth.getSession();

    if (!session) {
        mostrarVista('vista-auth');
        return;
    }

    usuarioActual = session.user;

    const { data: empresas, error } = await supabase
        .from('empresas')
        .select('*')
        .eq('owner_user_id', usuarioActual.id)
        .is('eliminado_en', null)
        .limit(1);

    if (error) {
        alert('Error al cargar tu cuenta: ' + error.message);
        return;
    }

    if (!empresas || empresas.length === 0) {
        mostrarVista('vista-onboarding');
        return;
    }

    empresaActual = empresas[0];
    mostrarVista('vista-dashboard');
    inicializarFechasCortePorDefecto();
    await cargarDatosTablero();
}

// Eventos de Login / Registro
document.getElementById('tab-login').addEventListener('click', () => {
    modoAuth = 'LOGIN';
    document.getElementById('tab-login').className = 'py-2 rounded-lg bg-white text-tikoNavy shadow-sm';
    document.getElementById('tab-signup').className = 'py-2 rounded-lg text-slate-500';
    document.getElementById('btn-auth-submit').textContent = 'Entrar al tablero';
});

document.getElementById('tab-signup').addEventListener('click', () => {
    modoAuth = 'SIGNUP';
    document.getElementById('tab-signup').className = 'py-2 rounded-lg bg-white text-tikoNavy shadow-sm';
    document.getElementById('tab-login').className = 'py-2 rounded-lg text-slate-500';
    document.getElementById('btn-auth-submit').textContent = 'Crear cuenta TIKO';
});

document.getElementById('form-auth').addEventListener('submit', async e => {
    e.preventDefault();
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    const alerta = document.getElementById('auth-alerta');
    alerta.classList.add('hidden');

    const resultado = modoAuth === 'LOGIN'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });

    if (resultado.error) {
        alerta.textContent = resultado.error.message;
        alerta.className = 'rounded-xl p-3 text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
        alerta.classList.remove('hidden');
        return;
    }

    await verificarSesion();
});

document.getElementById('btn-cerrar-sesion').addEventListener('click', async () => {
    await supabase.auth.signOut();
    mostrarVista('vista-auth');
});

// ============================================================================
// 2. ONBOARDING EN 30 SEGUNDOS (PRIMERA CONFIGURACIÓN DE NEGOCIO)
// ============================================================================

document.getElementById('btn-onb-gps').addEventListener('click', () => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(pos => {
        document.getElementById('onb-lat').value = pos.coords.latitude.toFixed(7);
        document.getElementById('onb-lng').value = pos.coords.longitude.toFixed(7);
    }, () => {
        alert('No se pudo obtener ubicación automática; puedes escribirla después.');
    }, { enableHighAccuracy: true });
});

document.getElementById('form-onboarding').addEventListener('submit', async e => {
    e.preventDefault();
    const alerta = document.getElementById('onb-alerta');
    alerta.classList.add('hidden');

    try {
        const nombreComercial = document.getElementById('onb-empresa').value.trim();
        const { data: empData, error: empErr } = await supabase
            .from('empresas')
            .insert({
                owner_user_id: usuarioActual.id,
                nombre_comercial: nombreComercial,
                plan: 'Semilla',
                limite_empleados: 2
            })
            .select()
            .single();

        if (empErr) throw empErr;

        const lat = document.getElementById('onb-lat').value;
        const lng = document.getElementById('onb-lng').value;

        await supabase.from('sucursales').insert({
            empresa_id: empData.id,
            nombre: document.getElementById('onb-sucursal').value.trim() || 'Matriz',
            latitud: lat ? Number(lat) : null,
            longitud: lng ? Number(lng) : null,
            radio_metros: Number(document.getElementById('onb-radio').value || 40),
            permite_ruta: true
        });

        await supabase.from('turnos').insert({
            empresa_id: empData.id,
            nombre: 'Turno General',
            hora_entrada: document.getElementById('onb-entrada').value,
            hora_salida: document.getElementById('onb-salida').value,
            tolerancia_minutos: Number(document.getElementById('onb-tolerancia').value || 10),
            requiere_comida: document.getElementById('onb-comida').checked
        });

        await verificarSesion();
    } catch (err) {
        alerta.textContent = err.message;
        alerta.classList.remove('hidden');
    }
});

// ============================================================================
// 3. CARGA DE DATOS DEL TABLERO Y SEMÁFORO DIARIO
// ============================================================================

async function cargarDatosTablero() {
    const { inicioISO, finISO, fechaDateSQL } = rangoHoyLocalISO();

    document.getElementById('dash-empresa-nombre').textContent = empresaActual.nombre_comercial;
    document.getElementById('lbl-fecha-hoy').textContent = new Date().toLocaleDateString('es-MX', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });

    const [resSuc, resTur, resEmp, resChec, resInc, resExt] = await Promise.all([
        supabase.from('sucursales').select('*').eq('empresa_id', empresaActual.id).is('eliminado_en', null),
        supabase.from('turnos').select('*').eq('empresa_id', empresaActual.id).is('eliminado_en', null),
        supabase.from('empleados').select('*, turnos(nombre, hora_entrada, hora_salida), sucursales(nombre)')
            .eq('empresa_id', empresaActual.id)
            .eq('estatus', 'activo')
            .is('eliminado_en', null)
            .order('nombre_completo'),
        supabase.from('checadas').select('*')
            .eq('empresa_id', empresaActual.id)
            .gte('fecha_hora_servidor', inicioISO)
            .lte('fecha_hora_servidor', finISO)
            .order('fecha_hora_servidor', { ascending: true }),
        supabase.from('incidencias_y_ajustes').select('*')
            .eq('empresa_id', empresaActual.id)
            .eq('fecha_aplicacion', fechaDateSQL)
            .is('eliminado_en', null),
        supabase.from('checadas').select('*, empleados(nombre_completo, esquema_nomina)')
            .eq('empresa_id', empresaActual.id)
            .eq('estatus_hora_extra', 'PENDIENTE_VALIDACION')
            .order('fecha_hora_servidor', { ascending: false })
    ]);

    sucursales = resSuc.data || [];
    turnos = resTur.data || [];
    empleados = resEmp.data || [];
    checadasHoy = resChec.data || [];
    incidenciasHoy = resInc.data || [];
    horasExtraPendientes = resExt.data || [];

    actualizarSelectoresAlta();
    renderizarSemaforoYListaHoy();
    renderizarHorasExtra();
    renderizarEquipo();
}

function renderizarSemaforoYListaHoy() {
    let aTiempo = 0;
    let retardos = 0;
    let ausentes = 0;

    const filasProcesadas = empleados.map(emp => {
        const entrada = checadasHoy.find(c => c.empleado_id === emp.id && c.tipo_evento === 'ENTRADA');
        const salida = checadasHoy.find(c => c.empleado_id === emp.id && c.tipo_evento === 'SALIDA');
        const incidencia = incidenciasHoy.find(i => i.empleado_id === emp.id && ['F', 'J', 'INC', 'VAC'].includes(i.tipo_incidencia));

        let estado = 'AUSENTE'; // 'A_TIEMPO' | 'RETARDO' | 'INCIDENCIA' | 'AUSENTE'
        if (entrada) {
            if (entrada.minutos_retardo > 0) {
                estado = 'RETARDO';
                retardos++;
            } else {
                estado = 'A_TIEMPO';
                aTiempo++;
            }
        } else if (incidencia) {
            estado = 'INCIDENCIA';
            if (incidencia.tipo_incidencia === 'F') ausentes++;
        } else {
            estado = 'AUSENTE';
            ausentes++;
        }

        return { emp, entrada, salida, incidencia, estado };
    });

    // Actualizar tarjetas KPI superiores
    document.getElementById('kpi-atiempo').textContent = aTiempo;
    document.getElementById('kpi-retardos').textContent = retardos;
    document.getElementById('kpi-ausentes').textContent = ausentes;
    document.getElementById('kpi-extras').textContent = horasExtraPendientes.length;

    const textoPlan = `Plan ${empresaActual.plan} • ${empleados.length} / ${empresaActual.limite_empleados} activos`;
    document.getElementById('dash-plan-info').textContent = textoPlan;
    document.getElementById('badge-cupo-plan').textContent = `${empleados.length} / ${empresaActual.limite_empleados} lugares`;

    // Banner amigable cuando todo está en orden
    const bannerOrden = document.getElementById('banner-todo-orden');
    if (empleados.length > 0 && retardos === 0 && ausentes === 0) {
        bannerOrden.classList.remove('hidden');
    } else {
        bannerOrden.classList.add('hidden');
    }

    // Filtrar vista según botón seleccionado
    const filtradas = filasProcesadas.filter(item => {
        if (filtroHoy === 'AUSENTES') return item.estado === 'AUSENTE' || item.estado === 'INCIDENCIA';
        if (filtroHoy === 'RETARDOS') return item.estado === 'RETARDO';
        return true;
    });

    const contenedor = document.getElementById('lista-asistencia-hoy');
    if (filtradas.length === 0) {
        contenedor.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-200">No hay registros en esta vista.</div>`;
        return;
    }

    contenedor.innerHTML = filtradas.map(({ emp, entrada, salida, incidencia, estado }) => {
        const badgeEsquema = emp.esquema_nomina === 'IMSS'
            ? `<span class="px-2 py-0.5 rounded text-[10px] font-extrabold bg-tikoNavy/10 text-tikoNavy">IMSS</span>`
            : `<span class="px-2 py-0.5 rounded text-[10px] font-extrabold bg-slate-200 text-slate-700">NETO</span>`;

        let bloqueEstado = '';
        let accionesRapidas = '';

        if (estado === 'A_TIEMPO') {
            bloqueEstado = `
                <span class="px-2.5 py-1 rounded-full text-xs font-extrabold bg-tikoCyan/15 text-tikoNavy">
                    Entrada ${formatearHoraCorta(entrada.fecha_hora_servidor)} ${salida ? `• Salida ${formatearHoraCorta(salida.fecha_hora_servidor)}` : ''}
                </span>`;
        } else if (estado === 'RETARDO') {
            const alertaReloj = entrada.desfase_reloj_segundos > 60
                ? `<span class="ml-1 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px]">Desfase reloj</span>`
                : '';
            bloqueEstado = `
                <span class="px-2.5 py-1 rounded-full text-xs font-extrabold bg-tikoOrange text-tikoNavy">
                    Retardo +${entrada.minutos_retardo} min (${formatearHoraCorta(entrada.fecha_hora_servidor)})
                </span>${alertaReloj}
                <p class="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mt-2">
                    <strong>Motivo:</strong> ${entrada.nota_obligatoria || 'Sin nota'}
                    ${entrada.autorizado_por ? `<span class="block text-[11px] text-amber-700 mt-0.5">Autorizó: ${entrada.autorizado_por}</span>` : ''}
                </p>`;
        } else if (estado === 'INCIDENCIA') {
            const etiquetas = { F: 'Falta injustificada (F)', J: 'Falta justificada (J)', INC: 'Incapacidad (INC)', VAC: 'Vacaciones' };
            bloqueEstado = `
                <span class="px-2.5 py-1 rounded-full text-xs font-extrabold bg-slate-800 text-white">
                    ${etiquetas[incidencia.tipo_incidencia] || incidencia.tipo_incidencia}
                </span>
                <p class="text-xs text-slate-600 mt-1.5">
                    ${incidencia.motivo} ${incidencia.folio_oficial ? `• <strong>Folio:</strong> ${incidencia.folio_oficial}` : ''}
                </p>`;
        } else {
            bloqueEstado = `
                <span class="px-2.5 py-1 rounded-full text-xs font-extrabold bg-rose-100 text-rose-700">
                    Sin registro hoy
                </span>`;
            accionesRapidas = `
                <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                    <button onclick="window.tikoMarcarFaltaDirecta('${emp.id}', '${emp.nombre_completo}')"
                        class="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold">
                        F (Falta)
                    </button>
                    <button onclick="window.tikoAbrirModalIncidencia('${emp.id}', '${emp.nombre_completo}', 'J')"
                        class="px-3 py-1.5 rounded-lg bg-tikoNavy hover:opacity-90 text-white text-xs font-extrabold">
                        J (Justificada)
                    </button>
                    <button onclick="window.tikoAbrirModalIncidencia('${emp.id}', '${emp.nombre_completo}', 'INC')"
                        class="px-3 py-1.5 rounded-lg bg-tikoOrange hover:brightness-105 text-tikoNavy text-xs font-extrabold">
                        INC (Incapacidad)
                    </button>
                    <button onclick="window.tikoRegistrarContingencia('${emp.id}', '${emp.sucursal_id || ''}')"
                        class="ml-auto px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">
                        Checar por contingencia
                    </button>
                </div>`;
        }

        return `
            <div class="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2.5">
                <div class="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <div class="flex items-center gap-2">
                            <h3 class="text-sm font-extrabold text-tikoNavy">${emp.nombre_completo}</h3>
                            ${badgeEsquema}
                        </div>
                        <p class="text-[11px] text-slate-400">
                            ${emp.turnos?.nombre || 'Turno'} (${emp.turnos?.hora_entrada?.slice(0, 5) || '09:00'}) • ${emp.modalidad_trabajo === 'RUTA' ? 'Ruta' : (emp.sucursales?.nombre || 'Matriz')}
                        </p>
                    </div>
                    <div class="text-right">${bloqueEstado}</div>
                </div>
                ${accionesRapidas}
            </div>`;
    }).join('');
}

// ============================================================================
// 4. ACCIONES RÁPIDAS DE PASE DE LISTA (F / J / INC / CONTINGENCIA)
// ============================================================================

window.tikoMarcarFaltaDirecta = async (empleadoId, nombre) => {
    if (!confirm(`¿Marcar Falta Injustificada (F) hoy para ${nombre}?`)) return;
    const { fechaDateSQL } = rangoHoyLocalISO();

    const { error } = await supabase.from('incidencias_y_ajustes').insert({
        empresa_id: empresaActual.id,
        empleado_id: empleadoId,
        fecha_aplicacion: fechaDateSQL,
        tipo_incidencia: 'F',
        motivo: 'Inasistencia sin aviso registrada en pase de lista diario',
        registrado_por: usuarioActual.id
    });

    if (error) {
        alert('Error: ' + error.message);
        return;
    }
    await cargarDatosTablero();
};

window.tikoAbrirModalIncidencia = (empleadoId, nombre, tipo) => {
    document.getElementById('modal-inc-emp-id').value = empleadoId;
    document.getElementById('modal-inc-tipo').value = tipo;
    document.getElementById('modal-inc-titulo').textContent =
        tipo === 'INC' ? 'Registrar Incapacidad (INC)' : 'Registrar Falta Justificada (J)';
    document.getElementById('modal-inc-subtitulo').textContent = `Colaborador: ${nombre}`;
    document.getElementById('modal-inc-folio').value = '';
    document.getElementById('modal-inc-motivo').value = '';

    const grupoFolio = document.getElementById('grupo-folio-imss');
    if (tipo === 'INC') {
        grupoFolio.classList.remove('hidden');
    } else {
        grupoFolio.classList.add('hidden');
    }

    document.getElementById('modal-incidencia').classList.remove('hidden');
};

document.getElementById('form-modal-inc').addEventListener('submit', async e => {
    e.preventDefault();
    const { fechaDateSQL } = rangoHoyLocalISO();

    const { error } = await supabase.from('incidencias_y_ajustes').insert({
        empresa_id: empresaActual.id,
        empleado_id: document.getElementById('modal-inc-emp-id').value,
        fecha_aplicacion: fechaDateSQL,
        tipo_incidencia: document.getElementById('modal-inc-tipo').value,
        folio_oficial: document.getElementById('modal-inc-folio').value.trim() || null,
        motivo: document.getElementById('modal-inc-motivo').value.trim(),
        registrado_por: usuarioActual.id
    });

    if (error) {
        alert('No se pudo guardar la incidencia: ' + error.message);
        return;
    }

    document.getElementById('modal-incidencia').classList.add('hidden');
    await cargarDatosTablero();
});

document.getElementById('btn-cerrar-modal-inc').addEventListener('click', () => {
    document.getElementById('modal-incidencia').classList.add('hidden');
});
document.getElementById('btn-cancelar-modal-inc').addEventListener('click', () => {
    document.getElementById('modal-incidencia').classList.add('hidden');
});

window.tikoRegistrarContingencia = async (empleadoId, sucursalId) => {
    const motivo = prompt('Bitácora de contingencia: indica motivo (ej. Sin batería / Sin datos en sucursal):');
    if (!motivo || motivo.trim().length < 3) return;

    const { error } = await supabase.from('checadas').insert({
        empresa_id: empresaActual.id,
        empleado_id: empleadoId,
        sucursal_id: sucursalId || null,
        tipo_evento: 'ENTRADA',
        fecha_hora_dispositivo: new Date().toISOString(),
        es_offline: false,
        minutos_retardo: 0,
        nota_obligatoria: `CONTINGENCIA SUPERVISOR: ${motivo.trim()}`,
        autorizado_por: usuarioActual.email,
        es_contingencia_supervisor: true,
        firma_webauthn: `CONTINGENCIA_${usuarioActual.id}_${Date.now()}`,
        hash_integridad: 'PENDIENTE_TRIGGER'
    });

    if (error) {
        alert('Error al registrar contingencia: ' + error.message);
        return;
    }
    await cargarDatosTablero();
};

// ============================================================================
// 5. APROBACIÓN DE HORAS EXTRA
// ============================================================================

function renderizarHorasExtra() {
    const badgeTab = document.getElementById('badge-tab-extras');
    if (horasExtraPendientes.length > 0) {
        badgeTab.textContent = horasExtraPendientes.length;
        badgeTab.classList.remove('hidden');
    } else {
        badgeTab.classList.add('hidden');
    }

    const contenedor = document.getElementById('lista-horas-extra');
    if (horasExtraPendientes.length === 0) {
        contenedor.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2">
                <p class="text-sm font-bold text-tikoNavy">Sin horas extra pendientes de autorización</p>
                <p class="text-xs text-slate-400">Cuando un colaborador marque tiempo adicional con motivo, aparecerá aquí.</p>
            </div>`;
        return;
    }

    contenedor.innerHTML = horasExtraPendientes.map(reg => {
        const horasDec = (reg.minutos_excedentes / 60).toFixed(2);
        const fecha = new Date(reg.fecha_hora_servidor).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });

        return `
            <div class="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="space-y-1">
                    <div class="flex items-center gap-2">
                        <span class="text-sm font-extrabold text-tikoNavy">${reg.empleados?.nombre_completo || 'Colaborador'}</span>
                        <span class="px-2 py-0.5 rounded-full text-xs font-black bg-tikoCyan/20 text-tikoNavy">
                            +${reg.minutos_excedentes} min (${horasDec} hrs)
                        </span>
                        <span class="text-xs text-slate-400">${fecha}</span>
                    </div>
                    <p class="text-xs text-slate-700"><strong>Actividad:</strong> ${reg.motivo_hora_extra || 'No especificada'}</p>
                    <p class="text-[11px] text-slate-500"><strong>Autorizó en sitio:</strong> ${reg.autorizado_por || 'No indicado'}</p>
                </div>

                <div class="flex gap-2 shrink-0">
                    <button onclick="window.tikoResolverExtra('${reg.id}', 'RECHAZADA')"
                        class="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold">
                        Rechazar
                    </button>
                    <button onclick="window.tikoResolverExtra('${reg.id}', 'AUTORIZADA')"
                        class="px-4 py-2 rounded-xl bg-tikoCyan hover:brightness-105 text-tikoNavy text-xs font-black shadow-sm">
                        Aprobar pago
                    </button>
                </div>
            </div>`;
    }).join('');
}

window.tikoResolverExtra = async (checadaId, nuevoEstatus) => {
    const { error } = await supabase.rpc('rpc_resolver_hora_extra', {
        p_checada_id: checadaId,
        p_nuevo_estatus: nuevoEstatus
    });

    if (error) {
        alert('Error al actualizar hora extra: ' + error.message);
        return;
    }
    await cargarDatosTablero();
};

// ============================================================================
// 6. ALTA DE EQUIPO Y ENLACES DE WHATSAPP
// ============================================================================

function actualizarSelectoresAlta() {
    const selSuc = document.getElementById('emp-sucursal');
    const selTur = document.getElementById('emp-turno');

    selSuc.innerHTML = sucursales.map(s => `<option value="${s.id}">${s.nombre}</option>`).join('');
    selTur.innerHTML = turnos.map(t => `<option value="${t.id}">${t.nombre} (${t.hora_entrada.slice(0, 5)} - ${t.hora_salida.slice(0, 5)})</option>`).join('');
}

function mostrarCajaInvitacionWhatsApp(nombre, telefono, token) {
    const url = construirUrlInvitacion(token);
    const telWa = normalizarTelefonoMexico(telefono);
    const mensaje = encodeURIComponent(
        `Hola ${nombre}, te comparto tu enlace de TIKO para registrar tu asistencia en ${empresaActual.nombre_comercial}. Ábrelo desde tu celular para vincular tu huella: ${url}`
    );

    document.getElementById('wa-titulo').textContent = `Invitación lista para ${nombre}`;
    document.getElementById('wa-url-input').value = url;
    document.getElementById('btn-abrir-wa').href = `https://wa.me/${telWa}?text=${mensaje}`;
    document.getElementById('caja-link-whatsapp').classList.remove('hidden');
}

document.getElementById('btn-copiar-wa').addEventListener('click', () => {
    const input = document.getElementById('wa-url-input');
    input.select();
    navigator.clipboard.writeText(input.value);
    document.getElementById('btn-copiar-wa').textContent = '¡Copiado!';
    setTimeout(() => {
        document.getElementById('btn-copiar-wa').textContent = 'Copiar link';
    }, 1500);
});

document.getElementById('form-alta-empleado').addEventListener('submit', async e => {
    e.preventDefault();
    const alerta = document.getElementById('emp-alerta');
    alerta.classList.add('hidden');

    const nombre = document.getElementById('emp-nombre').value.trim();
    const telefono = document.getElementById('emp-telefono').value.trim();

    const { data, error } = await supabase
        .from('empleados')
        .insert({
            empresa_id: empresaActual.id,
            sucursal_id: document.getElementById('emp-sucursal').value || null,
            turno_id: document.getElementById('emp-turno').value || null,
            nombre_completo: nombre,
            telefono,
            esquema_nomina: document.getElementById('emp-esquema').value,
            modalidad_trabajo: document.getElementById('emp-modalidad').value
        })
        .select()
        .single();

    if (error) {
        alerta.textContent = error.message.includes('policy')
            ? `Alcanzaste el límite de ${empresaActual.limite_empleados} empleados de tu plan actual.`
            : error.message;
        alerta.classList.remove('hidden');
        return;
    }

    document.getElementById('emp-nombre').value = '';
    document.getElementById('emp-telefono').value = '';
    mostrarCajaInvitacionWhatsApp(data.nombre_completo, data.telefono, data.token_invitacion);
    await cargarDatosTablero();
});

function renderizarEquipo() {
    const contenedor = document.getElementById('lista-empleados-equipo');
    if (empleados.length === 0) {
        contenedor.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-200">Aún no tienes colaboradores registrados.</div>`;
        return;
    }

    contenedor.innerHTML = empleados.map(emp => {
        const estadoChip = emp.invitacion_usada
            ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Celular vinculado</span>`
            : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">Pendiente activar</span>`;

        return `
            <div class="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <div class="flex items-center gap-2">
                        <span class="text-sm font-extrabold text-tikoNavy">${emp.nombre_completo}</span>
                        ${estadoChip}
                    </div>
                    <p class="text-xs text-slate-500 mt-0.5">
                        Tel: ${emp.telefono} • Esquema: <strong>${emp.esquema_nomina}</strong> • ${emp.modalidad_trabajo}
                    </p>
                </div>

                <div class="flex items-center gap-2">
                    <button onclick="window.tikoReenviarInvitacion('${emp.id}', '${emp.nombre_completo}', '${emp.telefono}')"
                        class="px-3 py-1.5 rounded-xl bg-tikoBg hover:bg-slate-200 text-tikoNavy text-xs font-bold">
                        ${emp.invitacion_usada ? 'Cambiar teléfono' : 'Link WhatsApp'}
                    </button>
                    <button onclick="window.tikoBajaEmpleado('${emp.id}', '${emp.nombre_completo}')"
                        class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold">
                        Baja
                    </button>
                </div>
            </div>`;
    }).join('');
}

window.tikoReenviarInvitacion = async (empId, nombre, telefono) => {
    const nuevoToken = crypto.randomUUID();
    const { error } = await supabase
        .from('empleados')
        .update({ token_invitacion: nuevoToken, invitacion_usada: false })
        .eq('id', empId);

    if (error) {
        alert('No se pudo regenerar el enlace: ' + error.message);
        return;
    }
    mostrarCajaInvitacionWhatsApp(nombre, telefono, nuevoToken);
    await cargarDatosTablero();
};

window.tikoBajaEmpleado = async (empId, nombre) => {
    if (!confirm(`¿Dar de baja a ${nombre}? Su acceso quedará revocado y su historial pasará a respaldo de 30 días.`)) return;

    const { error } = await supabase
        .from('empleados')
        .update({
            estatus: 'baja',
            fecha_baja: new Date().toISOString(),
            eliminado_en: new Date().toISOString()
        })
        .eq('id', empId);

    if (error) {
        alert('Error al procesar baja: ' + error.message);
        return;
    }
    await cargarDatosTablero();
};

// ============================================================================
// 7. CORTE FLEXIBLE DE PRENÓMINA (VISTA PREVIA LISTA PARA TAREA 5 EXCEL)
// ============================================================================

function inicializarFechasCortePorDefecto() {
    const hoy = new Date();
    const diaInicio = hoy.getDate() <= 15 ? 1 : 16;
    const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), diaInicio, 0, 0);
    const fin = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 23, 59);

    const aLocalInput = d => {
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    document.getElementById('corte-inicio').value = aLocalInput(inicio);
    document.getElementById('corte-fin').value = aLocalInput(fin);
}

async function calcularResumenCorte() {
    const inicioVal = document.getElementById('corte-inicio').value;
    const finVal = document.getElementById('corte-fin').value;
    if (!inicioVal || !finVal) return [];

    const inicioISO = new Date(inicioVal).toISOString();
    const finISO = new Date(finVal).toISOString();
    const inicioFecha = inicioVal.slice(0, 10);
    const finFecha = finVal.slice(0, 10);

    const [resChec, resInc] = await Promise.all([
        supabase.from('checadas').select('*')
            .eq('empresa_id', empresaActual.id)
            .gte('fecha_hora_servidor', inicioISO)
            .lte('fecha_hora_servidor', finISO),
        supabase.from('incidencias_y_ajustes').select('*')
            .eq('empresa_id', empresaActual.id)
            .gte('fecha_aplicacion', inicioFecha)
            .lte('fecha_aplicacion', finFecha)
            .is('eliminado_en', null)
    ]);

    const checadasPeriodo = resChec.data || [];
    const incPeriodo = resInc.data || [];

    return empleados.map(emp => {
        const entradas = checadasPeriodo.filter(c => c.empleado_id === emp.id && c.tipo_evento === 'ENTRADA');
        const salidas = checadasPeriodo.filter(c => c.empleado_id === emp.id && c.tipo_evento === 'SALIDA');
        const incs = incPeriodo.filter(i => i.empleado_id === emp.id);

        const diasLaborados = entradas.length;
        const retardosCount = entradas.filter(e => e.minutos_retardo > 0).length;
        const minutosRetardoTotal = entradas.reduce((acc, e) => acc + (e.minutos_retardo || 0), 0);
        const faltas = incs.filter(i => i.tipo_incidencia === 'F').length;
        const justificadas = incs.filter(i => i.tipo_incidencia === 'J').length;
        const incapacidades = incs.filter(i => i.tipo_incidencia === 'INC').length;
        const minutosExtraAprobados = salidas
            .filter(s => s.estatus_hora_extra === 'AUTORIZADA')
            .reduce((acc, s) => acc + (s.minutos_excedentes || 0), 0);

        return {
            nombre: emp.nombre_completo,
            esquema: emp.esquema_nomina,
            diasLaborados,
            faltas,
            justificadas,
            incapacidades,
            retardosCount,
            minutosRetardoTotal,
            horasExtraAprobadas: Number((minutosExtraAprobados / 60).toFixed(2))
        };
    });
}

document.getElementById('btn-previsualizar-corte').addEventListener('click', async () => {
    const filas = await calcularResumenCorte();
    const cont = document.getElementById('contenedor-preview-corte');

    if (filas.length === 0) {
        cont.innerHTML = `<p class="text-xs text-slate-400">No hay empleados activos para calcular.</p>`;
        return;
    }

    cont.innerHTML = `
        <table class="w-full text-left border-collapse text-xs">
            <thead>
                <tr class="bg-tikoBg text-tikoNavy border-b border-slate-200">
                    <th class="p-2.5 font-extrabold">Colaborador</th>
                    <th class="p-2.5 font-extrabold">Esquema</th>
                    <th class="p-2.5 font-extrabold text-center">Días Lab.</th>
                    <th class="p-2.5 font-extrabold text-center">F</th>
                    <th class="p-2.5 font-extrabold text-center">J</th>
                    <th class="p-2.5 font-extrabold text-center">INC</th>
                    <th class="p-2.5 font-extrabold text-center">Retardos</th>
                    <th class="p-2.5 font-extrabold text-center">Hrs Extra Apr.</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
                ${filas.map(f => `
                    <tr>
                        <td class="p-2.5 font-bold text-slate-800">${f.nombre}</td>
                        <td class="p-2.5 font-semibold">${f.esquema}</td>
                        <td class="p-2.5 text-center font-bold text-tikoNavy">${f.diasLaborados}</td>
                        <td class="p-2.5 text-center text-rose-600 font-bold">${f.faltas}</td>
                        <td class="p-2.5 text-center">${f.justificadas}</td>
                        <td class="p-2.5 text-center">${f.incapacidades}</td>
                        <td class="p-2.5 text-center text-amber-700">${f.retardosCount} (${f.minutosRetardoTotal}m)</td>
                        <td class="p-2.5 text-center font-extrabold text-emerald-700">${f.horasExtraAprobadas}</td>
                    </tr>
                `).join('')}
            </tbody>
        </table>`;
});

document.getElementById('btn-exportar-excel').addEventListener('click', async () => {
    const btn = document.getElementById('btn-exportar-excel');
    const inicioVal = document.getElementById('corte-inicio').value;
    const finVal = document.getElementById('corte-fin').value;

    btn.disabled = true;
    btn.textContent = 'Generando...';

    try {
        await exportarCorteExcel({
            supabase,
            empresa: empresaActual,
            empleados,
            inicioVal,
            finVal
        });
    } catch (err) {
        alert('Error al generar Excel: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Descargar Excel';
    }
});

// ============================================================================
// 8. NAVEGACIÓN DE PESTAÑAS Y FILTROS
// ============================================================================

document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.addEventListener('click', () => {
        const destino = btn.dataset.tab;
        document.querySelectorAll('.nav-tab').forEach(b => {
            b.className = 'nav-tab px-4 py-2.5 rounded-xl text-xs font-extrabold bg-white text-slate-600 border border-slate-200 shrink-0 flex items-center gap-1.5';
        });
        btn.className = 'nav-tab px-4 py-2.5 rounded-xl text-xs font-extrabold bg-tikoNavy text-white shadow-sm shrink-0 flex items-center gap-1.5';

        document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
        document.getElementById(`panel-${destino}`).classList.remove('hidden');
    });
});

document.querySelectorAll('.btn-filtro-hoy').forEach(btn => {
    btn.addEventListener('click', () => {
        filtroHoy = btn.dataset.filtro;
        document.querySelectorAll('.btn-filtro-hoy').forEach(b => {
            b.className = 'btn-filtro-hoy px-3 py-1.5 rounded-lg font-bold bg-white text-slate-600 border border-slate-200';
        });
        btn.className = 'btn-filtro-hoy px-3 py-1.5 rounded-lg font-bold bg-tikoNavy text-white';
        renderizarSemaforoYListaHoy();
    });
});

document.getElementById('btn-refrescar').addEventListener('click', cargarDatosTablero);

verificarSesion();