// ============================================================================
// TIKO - TU ASISTENCIA, EN ORDEN
// Archivo: js/admin-dashboard.js
// Descripción: Lógica completa del panel administrativo, turnos y sucursales
// ============================================================================

import { supabase } from './config.js';
import { exportarCorteExcel, descargarPaqueteCierreZip } from './payroll-export.js';

let empresaActual = null;
let empleadosLista = [];
let sucursalesLista = [];
let turnosLista = [];
let horasExtraPendientes = [];
let incidenciasLista = [];

function formatearHorasYMinutos(totalMinutos) {
    const mins = Math.max(0, Math.round(totalMinutos || 0));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m} minutos`;
    if (m === 0) return `${h} ${h === 1 ? 'hora' : 'horas'}`;
    return `${h} ${h === 1 ? 'hora' : 'horas'} ${m} minutos`;
}

function mostrarAlertaConfig(texto, esError = false) {
    const el = document.getElementById('alerta-config-operativa');
    if (!el) return;
    el.textContent = texto;
    el.className = esError
        ? 'rounded-2xl p-3.5 text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700'
        : 'rounded-2xl p-3.5 text-xs font-bold bg-emerald-50 border border-emerald-200 text-emerald-800';
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 5000);
}

// ============================================================================
// 1. NAVEGACIÓN POR PESTAÑAS
// ============================================================================
function activarTab(nombreTab) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        const activo = btn.dataset.tab === nombreTab;
        btn.className = activo
            ? 'tab-btn px-4 py-2.5 rounded-xl text-xs font-extrabold bg-tikoNavy text-white shadow-xs shrink-0 flex items-center gap-1.5'
            : 'tab-btn px-4 py-2.5 rounded-xl text-xs font-extrabold bg-white text-slate-600 border border-slate-200 shrink-0 flex items-center gap-1.5';
    });

    document.querySelectorAll('.tab-panel').forEach(panel => {
        panel.classList.toggle('hidden', panel.id !== `tab-${nombreTab}`);
    });
}

// ============================================================================
// 2. CARGA DE DATOS DESDE SUPABASE
// ============================================================================
async function cargarTodo() {
    const { data: empresas, error: errEmp } = await supabase
        .from('empresas')
        .select('*')
        .limit(1);

    if (errEmp || !empresas || empresas.length === 0) {
        document.getElementById('admin-empresa-nombre').textContent = 'Sin empresa vinculada';
        return;
    }

    empresaActual = empresas[0];
    document.getElementById('admin-empresa-nombre').textContent = empresaActual.nombre_comercial;

    await Promise.all([
        cargarSucursalesYTurnos(),
        cargarEmpleados(),
        cargarChecadasHoy(),
        cargarHorasExtra(),
        cargarIncidencias()
    ]);
}

async function cargarSucursalesYTurnos() {
    const [resSuc, resTur] = await Promise.all([
        supabase.from('sucursales')
            .select('*')
            .eq('empresa_id', empresaActual.id)
            .order('nombre', { ascending: true }),
        supabase.from('turnos')
            .select('*')
            .eq('empresa_id', empresaActual.id)
            .order('hora_entrada', { ascending: true })
    ]);

    sucursalesLista = resSuc.data || [];
    turnosLista = resTur.data || [];

    poblarSelectoresOperativos();
    renderizarSucursales();
    renderizarTurnos();
}

function poblarSelectoresOperativos() {
    const selSuc = document.getElementById('emp-sucursal');
    const selTur = document.getElementById('emp-turno');

    if (selSuc) {
        selSuc.innerHTML = sucursalesLista.length > 0
            ? sucursalesLista.map(s => `<option value="${s.id}">${s.nombre} (${s.radio_metros || 40} m)</option>`).join('')
            : '<option value="">Sin sucursales</option>';
    }

    if (selTur) {
        selTur.innerHTML = turnosLista.length > 0
            ? turnosLista.map(t => `<option value="${t.id}">${t.nombre} (${(t.hora_entrada || '').slice(0, 5)} - ${(t.hora_salida || '').slice(0, 5)})</option>`).join('')
            : '<option value="">Sin turnos</option>';
    }
}

// ============================================================================
// 3. GESTIÓN DE SUCURSALES Y COORDENADAS GPS
// ============================================================================
function renderizarSucursales() {
    const contenedor = document.getElementById('lista-sucursales');
    if (!contenedor) return;

    if (sucursalesLista.length === 0) {
        contenedor.innerHTML = `
            <div class="col-span-full text-center p-4 rounded-xl bg-tikoBg text-xs text-slate-500">
                Aún no tienes sucursales registradas. Agrega la primera arriba.
            </div>`;
        return;
    }

    contenedor.innerHTML = sucursalesLista.map(suc => {
        const tieneCoords = suc.latitud != null && suc.longitud != null;
        const linkMapa = tieneCoords
            ? `https://www.google.com/maps?q=${suc.latitud},${suc.longitud}`
            : '#';

        return `
            <div class="border border-slate-200 rounded-2xl p-4 bg-tikoBg/40 flex flex-col justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex items-center justify-between gap-2">
                        <h3 class="text-sm font-black text-tikoNavy">${suc.nombre}</h3>
                        <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-tikoCyan/15 text-tikoNavy">
                            Radio: ${suc.radio_metros || 40} m
                        </span>
                    </div>
                    <p class="text-xs font-mono text-slate-600">
                        ${tieneCoords ? `${Number(suc.latitud).toFixed(6)}, ${Number(suc.longitud).toFixed(6)}` : 'Sin coordenadas GPS'}
                    </p>
                </div>

                <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                    ${tieneCoords
                        ? `<a href="${linkMapa}" target="_blank" rel="noopener" class="text-xs font-bold text-tikoCyan hover:underline">Ver pin en mapa</a>`
                        : `<span class="text-[11px] text-amber-700 font-semibold">Requiere coordenadas</span>`
                    }
                    <button type="button" onclick="window.tikoEditarSucursal('${suc.id}')"
                        class="px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:border-tikoNavy text-tikoNavy text-xs font-extrabold">
                        Editar GPS
                    </button>
                </div>
            </div>`;
    }).join('');
}

window.tikoEditarSucursal = function (id) {
    const suc = sucursalesLista.find(s => s.id === id);
    if (!suc) return;

    document.getElementById('suc-id').value = suc.id;
    document.getElementById('suc-nombre').value = suc.nombre || '';
    document.getElementById('suc-latitud').value = suc.latitud ?? '';
    document.getElementById('suc-longitud').value = suc.longitud ?? '';
    document.getElementById('suc-radio').value = suc.radio_metros ?? 40;

    document.getElementById('suc-form-titulo').textContent = `Editando sucursal: ${suc.nombre}`;
    document.getElementById('btn-cancelar-sucursal').classList.remove('hidden');
    document.getElementById('suc-nombre').focus();
};

function limpiarFormularioSucursal() {
    document.getElementById('form-sucursal').reset();
    document.getElementById('suc-id').value = '';
    document.getElementById('suc-radio').value = 40;
    document.getElementById('suc-form-titulo').textContent = 'Agregar nueva sucursal';
    document.getElementById('btn-cancelar-sucursal').classList.add('hidden');
}

async function guardarSucursal(e) {
    e.preventDefault();
    const id = document.getElementById('suc-id').value.trim();
    const nombre = document.getElementById('suc-nombre').value.trim();
    const latitud = Number(document.getElementById('suc-latitud').value.trim());
    const longitud = Number(document.getElementById('suc-longitud').value.trim());
    const radio_metros = Number(document.getElementById('suc-radio').value);

    if (!nombre || Number.isNaN(latitud) || Number.isNaN(longitud)) {
        mostrarAlertaConfig('Verifica que el nombre, la latitud y la longitud sean válidos.', true);
        return;
    }

    if (latitud < -90 || latitud > 90 || longitud < -180 || longitud > 180) {
        mostrarAlertaConfig('Las coordenadas GPS están fuera de rango válido.', true);
        return;
    }

    const datos = {
        empresa_id: empresaActual.id,
        nombre,
        latitud: Number(latitud.toFixed(7)),
        longitud: Number(longitud.toFixed(7)),
        radio_metros: Math.max(15, Math.round(radio_metros || 40))
    };

    const { error } = id
        ? await supabase.from('sucursales').update(datos).eq('id', id)
        : await supabase.from('sucursales').insert(datos);

    if (error) {
        mostrarAlertaConfig(`Error al guardar sucursal: ${error.message}`, true);
        return;
    }

    limpiarFormularioSucursal();
    await cargarSucursalesYTurnos();
    mostrarAlertaConfig(id ? 'Coordenadas y datos de sucursal actualizados.' : 'Nueva sucursal creada correctamente.');
}

function capturarGpsSucursal() {
    const lbl = document.getElementById('lbl-gps-precision');
    if (!('geolocation' in navigator)) {
        mostrarAlertaConfig('Este navegador no soporta geolocalización.', true);
        return;
    }

    lbl.textContent = 'Obteniendo coordenadas GPS de alta precisión...';
    navigator.geolocation.getCurrentPosition(
        pos => {
            document.getElementById('suc-latitud').value = pos.coords.latitude.toFixed(7);
            document.getElementById('suc-longitud').value = pos.coords.longitude.toFixed(7);
            lbl.textContent = `Ubicación capturada con precisión de ±${Math.round(pos.coords.accuracy)} metros.`;
        },
        err => {
            lbl.textContent = 'No se pudo obtener GPS. Verifica los permisos de ubicación.';
            mostrarAlertaConfig(err.message || 'Error al capturar ubicación GPS.', true);
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
}

// ============================================================================
// 4. GESTIÓN DE TURNOS Y HORARIOS
// ============================================================================
function renderizarTurnos() {
    const contenedor = document.getElementById('lista-turnos');
    if (!contenedor) return;

    if (turnosLista.length === 0) {
        contenedor.innerHTML = `
            <div class="col-span-full text-center p-4 rounded-xl bg-tikoBg text-xs text-slate-500">
                Aún no tienes turnos configurados. Crea el primero arriba.
            </div>`;
        return;
    }

    contenedor.innerHTML = turnosLista.map(t => {
        const entrada = (t.hora_entrada || '09:00').slice(0, 5);
        const salida = (t.hora_salida || '18:00').slice(0, 5);
        const tol = t.tolerancia_minutos ?? 10;
        const comida = t.requiere_comida !== false ? 'Con comida' : 'Corrido sin comida';

        return `
            <div class="border border-slate-200 rounded-2xl p-4 bg-tikoBg/40 flex flex-col justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex items-center justify-between gap-2">
                        <h3 class="text-sm font-black text-tikoNavy">${t.nombre}</h3>
                        <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-tikoOrange/20 text-amber-900">
                            Tolerancia: ${tol} min
                        </span>
                    </div>
                    <p class="text-xs font-bold text-slate-700">
                        Horario: ${entrada} a ${salida} hrs • <span class="font-medium text-slate-500">${comida}</span>
                    </p>
                </div>

                <div class="flex justify-end pt-2 border-t border-slate-200/70">
                    <button type="button" onclick="window.tikoEditarTurno('${t.id}')"
                        class="px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:border-tikoNavy text-tikoNavy text-xs font-extrabold">
                        Editar horario
                    </button>
                </div>
            </div>`;
    }).join('');
}

window.tikoEditarTurno = function (id) {
    const t = turnosLista.find(item => item.id === id);
    if (!t) return;

    document.getElementById('turno-id').value = t.id;
    document.getElementById('turno-nombre').value = t.nombre || '';
    document.getElementById('turno-entrada').value = (t.hora_entrada || '09:00').slice(0, 5);
    document.getElementById('turno-salida').value = (t.hora_salida || '18:00').slice(0, 5);
    document.getElementById('turno-tolerancia').value = t.tolerancia_minutos ?? 10;
    document.getElementById('turno-comida').checked = t.requiere_comida !== false;

    document.getElementById('turno-form-titulo').textContent = `Editando turno: ${t.nombre}`;
    document.getElementById('btn-cancelar-turno').classList.remove('hidden');
    document.getElementById('turno-nombre').focus();
};

function limpiarFormularioTurno() {
    document.getElementById('form-turno').reset();
    document.getElementById('turno-id').value = '';
    document.getElementById('turno-entrada').value = '09:00';
    document.getElementById('turno-salida').value = '18:00';
    document.getElementById('turno-tolerancia').value = 10;
    document.getElementById('turno-comida').checked = true;
    document.getElementById('turno-form-titulo').textContent = 'Agregar nuevo turno';
    document.getElementById('btn-cancelar-turno').classList.add('hidden');
}

async function guardarTurno(e) {
    e.preventDefault();
    const id = document.getElementById('turno-id').value.trim();
    const nombre = document.getElementById('turno-nombre').value.trim();
    const hora_entrada = document.getElementById('turno-entrada').value;
    const hora_salida = document.getElementById('turno-salida').value;
    const tolerancia_minutos = Number(document.getElementById('turno-tolerancia').value);
    const requiere_comida = document.getElementById('turno-comida').checked;

    if (!nombre || !hora_entrada || !hora_salida) {
        mostrarAlertaConfig('Completa el nombre, hora de entrada y hora de salida del turno.', true);
        return;
    }

    const datos = {
        empresa_id: empresaActual.id,
        nombre,
        hora_entrada,
        hora_salida,
        tolerancia_minutos: Math.max(0, Math.round(tolerancia_minutos || 0)),
        requiere_comida
    };

    const { error } = id
        ? await supabase.from('turnos').update(datos).eq('id', id)
        : await supabase.from('turnos').insert(datos);

    if (error) {
        mostrarAlertaConfig(`Error al guardar turno: ${error.message}`, true);
        return;
    }

    limpiarFormularioTurno();
    await cargarSucursalesYTurnos();
    mostrarAlertaConfig(id ? 'Horario de turno actualizado correctamente.' : 'Nuevo turno creado correctamente.');
}

// ============================================================================
// 5. HORAS EXTRA PENDIENTES
// ============================================================================
async function cargarHorasExtra() {
    const { data } = await supabase
        .from('checadas')
        .select('*, empleados(nombre_completo)')
        .eq('empresa_id', empresaActual.id)
        .eq('estatus_hora_extra', 'PENDIENTE_VALIDACION')
        .order('fecha_hora_servidor', { ascending: false });

    horasExtraPendientes = data || [];
    renderizarHorasExtra();
}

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
                <p class="text-sm font-bold text-tikoNavy">Sin tiempo adicional pendiente de autorización</p>
                <p class="text-xs text-slate-400">Cuando un colaborador registre actividades fuera de turno, aparecerá aquí.</p>
            </div>`;
        return;
    }

    contenedor.innerHTML = horasExtraPendientes.map(reg => {
        const textoTiempo = formatearHorasYMinutos(reg.minutos_excedentes);
        const fecha = new Date(reg.fecha_hora_servidor).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
        const nombre = reg.empleados?.nombre_completo || 'Este trabajador';

        return `
            <div class="bg-white border-2 border-tikoCyan/40 rounded-2xl p-4 shadow-xs space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                        <span class="text-sm font-black text-tikoNavy">${nombre}</span>
                        <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-tikoOrange/20 text-amber-900">
                            ${textoTiempo}
                        </span>
                    </div>
                    <span class="text-xs font-semibold text-slate-400">${fecha}</span>
                </div>

                <p class="text-xs font-bold text-tikoNavy bg-tikoBg p-2.5 rounded-xl border border-slate-200/70">
                    ${nombre} cuenta con <strong>${textoTiempo}</strong> adicionales. ¿Es correcto y se suman a las horas extras?
                </p>

                <div class="text-xs text-slate-700 space-y-1">
                    <p><strong>Actividades realizadas:</strong> ${reg.motivo_hora_extra || 'No especificadas'}</p>
                    <p><strong>Autorizó en sitio:</strong> ${reg.autorizado_por || 'No indicado'}</p>
                </div>

                <div class="flex justify-end gap-2 pt-1">
                    <button onclick="window.tikoResolverExtra('${reg.id}', 'RECHAZADA')"
                        class="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold">
                        No procede (Rechazar)
                    </button>
                    <button onclick="window.tikoResolverExtra('${reg.id}', 'AUTORIZADA')"
                        class="px-4 py-2 rounded-xl bg-tikoCyan hover:brightness-105 text-tikoNavy text-xs font-black shadow-sm">
                        Sí, sumar a horas extra
                    </button>
                </div>
            </div>`;
    }).join('');
}

window.tikoResolverExtra = async function (checadaId, nuevoEstatus) {
    const { error } = await supabase
        .from('checadas')
        .update({ estatus_hora_extra: nuevoEstatus })
        .eq('id', checadaId);

    if (error) {
        alert(`Error al actualizar: ${error.message}`);
        return;
    }
    await cargarHorasExtra();
};

// ============================================================================
// 6. ASISTENCIA HOY, EQUIPO E INCIDENCIAS
// ============================================================================
async function cargarChecadasHoy() {
    const hoy = new Date();
    document.getElementById('lbl-fecha-hoy').textContent = hoy.toLocaleDateString('es-MX', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });

    const inicioDia = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 0, 0, 0).toISOString();
    const { data } = await supabase
        .from('checadas')
        .select('*, empleados(nombre_completo, esquema_nomina)')
        .eq('empresa_id', empresaActual.id)
        .gte('fecha_hora_servidor', inicioDia)
        .order('fecha_hora_servidor', { ascending: false });

    const lista = data || [];
    const contenedor = document.getElementById('lista-checadas-hoy');

    if (lista.length === 0) {
        contenedor.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-400">
                Sin checadas registradas el día de hoy.
            </div>`;
        return;
    }

    contenedor.innerHTML = lista.map(c => {
        const hora = new Date(c.fecha_hora_servidor).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
        const retardo = (c.minutos_retardo || 0) > 0
            ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-tikoOrange text-tikoNavy">+${c.minutos_retardo}m retardo</span>`
            : '';

        return `
            <div class="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div class="flex items-center gap-2">
                        <span class="text-xs font-black text-tikoNavy">${c.empleados?.nombre_completo || 'Colaborador'}</span>
                        <span class="px-2 py-0.5 rounded-lg text-[10px] font-extrabold bg-tikoBg text-tikoNavy">${c.tipo_evento}</span>
                        ${retardo}
                    </div>
                    <p class="text-[11px] text-slate-500 mt-0.5">
                        ${c.nota_obligatoria ? `Nota: "${c.nota_obligatoria}" • ` : ''}
                        ${c.dentro_geocerca ? 'Geocerca válida' : 'Fuera de rango'}
                    </p>
                </div>
                <span class="text-sm font-black text-tikoCyan">${hora}</span>
            </div>`;
    }).join('');
}

function mostrarAlertaEquipo(texto, esError = false) {
    const el = document.getElementById('alerta-equipo');
    if (!el) return;
    el.textContent = texto;
    el.className = esError
        ? 'rounded-2xl p-3.5 text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700'
        : 'rounded-2xl p-3.5 text-xs font-bold bg-emerald-50 border border-emerald-200 text-emerald-800';
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 5000);
}

function limpiarFormularioEmpleado() {
    const form = document.getElementById('form-nuevo-empleado');
    if (form) form.reset();
    document.getElementById('emp-id').value = '';
    document.getElementById('emp-form-titulo').textContent = 'Registrar nuevo colaborador';
    document.getElementById('emp-form-subtitulo').classList.add('hidden');
    document.getElementById('btn-cancelar-empleado').classList.add('hidden');
    document.getElementById('btn-guardar-empleado').textContent = '+ Agregar colaborador';
}

window.tikoEditarEmpleado = function (empleadoId) {
    const emp = empleadosLista.find(e => e.id === empleadoId);
    if (!emp) return;

    document.getElementById('emp-id').value = emp.id;
    document.getElementById('emp-nombre').value = emp.nombre_completo || '';
    document.getElementById('emp-telefono').value = emp.telefono || '';
    document.getElementById('emp-esquema').value = emp.esquema_nomina || 'IMSS';
    document.getElementById('emp-modalidad').value = emp.modalidad_trabajo === 'RUTA' ? 'RUTA' : 'FIJO';
    if (emp.sucursal_id) document.getElementById('emp-sucursal').value = emp.sucursal_id;
    if (emp.turno_id) document.getElementById('emp-turno').value = emp.turno_id;

    document.getElementById('emp-form-titulo').textContent = `Editando colaborador: ${emp.nombre_completo}`;
    document.getElementById('emp-form-subtitulo').classList.remove('hidden');
    document.getElementById('btn-cancelar-empleado').classList.remove('hidden');
    document.getElementById('btn-guardar-empleado').textContent = 'Guardar cambios';

    document.getElementById('form-nuevo-empleado').scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('emp-nombre').focus();
};

async function cargarEmpleados() {
    const [resEmp, resCreds] = await Promise.all([
        supabase
            .from('empleados')
            .select('*, turnos(nombre), sucursales(nombre)')
            .eq('empresa_id', empresaActual.id)
            .is('eliminado_en', null)
            .order('nombre_completo', { ascending: true }),
        supabase
            .from('credenciales_webauthn')
            .select('*')
    ]);

    empleadosLista = resEmp.data || [];
    const credencialesLista = resCreds.data || [];

    const empleadosConDispositivoActivo = new Set(
        credencialesLista
            .filter(c => c.activo !== false && c.activa !== false && !c.revocado && !c.revocado_en)
            .map(c => c.empleado_id)
    );

    const activosLista = empleadosLista.filter(e => e.estatus !== 'baja');

    const selInc = document.getElementById('inc-empleado');
    if (selInc) {
        selInc.innerHTML = activosLista.map(e => `<option value="${e.id}">${e.nombre_completo}</option>`).join('');
    }

    const contenedor = document.getElementById('lista-empleados');
    if (empleadosLista.length === 0) {
        contenedor.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-400">
                Aún no hay colaboradores registrados.
            </div>`;
        return;
    }

    contenedor.innerHTML = empleadosLista.map(emp => {
        const esBaja = emp.estatus === 'baja';
        const linkRegistro = `${window.location.origin}/registro.html?token=${emp.token_invitacion}`;
        const waTexto = encodeURIComponent(`Hola ${emp.nombre_completo}, activa tu checador TIKO en este enlace: ${linkRegistro}`);
        const vinculado = empleadosConDispositivoActivo.has(emp.id) || Boolean(emp.invitacion_usada);

        let diasRestantesPurga = 31;
        if (esBaja && emp.fecha_baja) {
            const diasPasados = Math.floor((Date.now() - new Date(emp.fecha_baja).getTime()) / 86400000);
            diasRestantesPurga = Math.max(0, 31 - diasPasados);
        }

        const badgeEstado = esBaja
            ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800">Baja • Purga en ${diasRestantesPurga}d</span>`
            : `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${vinculado ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                   ${vinculado ? 'Teléfono activo' : 'Pendiente vincular'}
               </span>`;

        const badgeModalidad = emp.modalidad_trabajo === 'RUTA'
            ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-100 text-tikoNavy">Ruta • Quetza GEO</span>`
            : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">${emp.sucursales?.nombre || 'Sucursal'}</span>`;

        const accionesHtml = esBaja
            ? `<button type="button" onclick="window.tikoCambiarEstatus('${emp.id}', 'activo')"
                   class="px-3 py-1.5 rounded-xl border border-tikoCyan bg-sky-50 hover:bg-sky-100 text-tikoNavy text-xs font-extrabold">
                   Reactivar colaborador
               </button>`
            : `<button type="button" onclick="window.tikoEditarEmpleado('${emp.id}')"
                   class="px-3 py-1.5 rounded-xl border border-tikoCyan/60 bg-sky-50 hover:bg-sky-100 text-tikoNavy text-xs font-extrabold">
                   Editar
               </button>
               <a href="https://wa.me/52${(emp.telefono || '').replace(/\D/g, '')}?text=${waTexto}" target="_blank" rel="noopener"
                   class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold">
                   Enviar WhatsApp
               </a>
               <button type="button" onclick="window.tikoResetDispositivo('${emp.id}')"
                   class="px-3 py-1.5 rounded-xl border border-slate-300 bg-tikoBg hover:bg-slate-200/70 text-tikoNavy text-xs font-bold">
                   Cambiar teléfono
               </button>
               <button type="button" onclick="window.tikoCambiarEstatus('${emp.id}', 'baja')"
                   class="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold">
                   Dar de baja
               </button>`;

        return `
            <div class="bg-white border ${esBaja ? 'border-rose-200/80 opacity-85' : 'border-slate-200'} rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="text-sm font-black ${esBaja ? 'text-slate-500 line-through' : 'text-tikoNavy'}">${emp.nombre_completo}</span>
                        ${badgeEstado}
                        ${badgeModalidad}
                    </div>
                    <p class="text-xs text-slate-500">
                        ${emp.esquema_nomina} • ${emp.turnos?.nombre || 'Sin turno'} • Tel: ${emp.telefono || '-'}
                    </p>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                    ${accionesHtml}
                </div>
            </div>`;
    }).join('');
}
window.tikoResetDispositivo = async function (empleadoId) {
    const { error } = await supabase.rpc('rpc_reiniciar_dispositivo_empleado', {
        p_empleado_id: empleadoId
    });

    if (error) {
        alert(`Error al reiniciar dispositivo: ${error.message}`);
        return;
    }

    await cargarEmpleados();
};

window.tikoCambiarEstatus = async function (empleadoId, nuevoEstatus) {
    const emp = empleadosLista.find(e => e.id === empleadoId);
    const nombre = emp ? emp.nombre_completo : 'este colaborador';

    const mensaje = nuevoEstatus === 'baja'
        ? `¿Dar de baja a ${nombre}?\n\nSe desvinculará su teléfono de inmediato y sus datos se purgarán definitivamente en 31 días.`
        : `¿Reactivar a ${nombre}?\n\nSe cancelará la purga de 31 días y se generará un enlace nuevo para vincular su teléfono.`;

    if (!confirm(mensaje)) return;

    const { error } = await supabase.rpc('rpc_cambiar_estatus_empleado', {
        p_empleado_id: empleadoId,
        p_nuevo_estatus: nuevoEstatus
    });

    if (error) {
        alert(`Error al actualizar estatus: ${error.message}`);
        return;
    }

    await cargarEmpleados();
};

async function cargarIncidencias() {
    const { data } = await supabase
        .from('incidencias_y_ajustes')
        .select('*, empleados(nombre_completo)')
        .eq('empresa_id', empresaActual.id)
        .is('eliminado_en', null)
        .order('fecha_aplicacion', { ascending: false })
        .limit(30);

    incidenciasLista = data || [];
    const contenedor = document.getElementById('lista-incidencias');

    if (incidenciasLista.length === 0) {
        contenedor.innerHTML = `<p class="text-center text-xs text-slate-400 py-4">Sin incidencias registradas.</p>`;
        return;
    }

    contenedor.innerHTML = incidenciasLista.map(inc => `
        <div class="bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2 text-xs">
            <div>
                <span class="font-black text-tikoNavy">${inc.empleados?.nombre_completo || 'Colaborador'}</span>
                <span class="mx-1.5 px-2 py-0.5 rounded bg-tikoBg font-extrabold text-tikoNavy">${inc.tipo_incidencia}</span>
                <span class="text-slate-500">${inc.fecha_aplicacion} — ${inc.motivo}</span>
            </div>
            <button type="button" onclick="window.tikoEliminarIncidencia('${inc.id}')"
                class="text-rose-600 hover:underline font-bold shrink-0">
                Quitar
            </button>
        </div>`).join('');
}

window.tikoEliminarIncidencia = async function (id) {
    await supabase
        .from('incidencias_y_ajustes')
        .update({ eliminado_en: new Date().toISOString() })
        .eq('id', id);
    await cargarIncidencias();
};

// ============================================================================
// 7. INICIALIZACIÓN Y EVENTOS
// ============================================================================
async function iniciarAdmin() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => activarTab(btn.dataset.tab));
    });

    // Pegado inteligente "lat, lng" desde Google Maps en el campo Latitud
    const inputLat = document.getElementById('suc-latitud');
    if (inputLat) {
        inputLat.addEventListener('input', e => {
            const val = e.target.value;
            if (val.includes(',')) {
                const partes = val.split(',').map(p => p.trim());
                if (partes.length >= 2 && !Number.isNaN(Number(partes[0])) && !Number.isNaN(Number(partes[1]))) {
                    e.target.value = partes[0];
                    document.getElementById('suc-longitud').value = partes[1];
                }
            }
        });
    }

    document.getElementById('btn-capturar-gps-sucursal')?.addEventListener('click', capturarGpsSucursal);
    document.getElementById('btn-nueva-sucursal-reset')?.addEventListener('click', limpiarFormularioSucursal);
    document.getElementById('btn-cancelar-sucursal')?.addEventListener('click', limpiarFormularioSucursal);
    document.getElementById('form-sucursal')?.addEventListener('submit', guardarSucursal);

    document.getElementById('btn-nuevo-turno-reset')?.addEventListener('click', limpiarFormularioTurno);
    document.getElementById('btn-cancelar-turno')?.addEventListener('click', limpiarFormularioTurno);
    document.getElementById('form-turno')?.addEventListener('submit', guardarTurno);

    document.getElementById('btn-refrescar-hoy')?.addEventListener('click', cargarChecadasHoy);

document.getElementById('btn-cancelar-empleado')?.addEventListener('click', limpiarFormularioEmpleado);

    document.getElementById('form-nuevo-empleado')?.addEventListener('submit', async e => {
        e.preventDefault();
        const empId = document.getElementById('emp-id').value.trim();

        const datosEmpleado = {
            nombre_completo: document.getElementById('emp-nombre').value.trim(),
            telefono: document.getElementById('emp-telefono').value.trim(),
            esquema_nomina: document.getElementById('emp-esquema').value,
            modalidad_trabajo: document.getElementById('emp-modalidad').value,
            sucursal_id: document.getElementById('emp-sucursal').value || null,
            turno_id: document.getElementById('emp-turno').value || null
        };

        if (empId) {
            const { error } = await supabase
                .from('empleados')
                .update(datosEmpleado)
                .eq('id', empId);

            if (error) {
                mostrarAlertaEquipo(`Error al actualizar colaborador: ${error.message}`, true);
                return;
            }

            limpiarFormularioEmpleado();
            await cargarEmpleados();
            mostrarAlertaEquipo('Datos del colaborador actualizados. Su teléfono reflejará el cambio automáticamente.');
            return;
        }

        const { error } = await supabase.from('empleados').insert({
            ...datosEmpleado,
            empresa_id: empresaActual.id,
            token_invitacion: crypto.randomUUID(),
            invitacion_usada: false,
            estatus: 'activo'
        });

        if (error) {
            mostrarAlertaEquipo(`Error al registrar colaborador: ${error.message}`, true);
            return;
        }

        limpiarFormularioEmpleado();
        await cargarEmpleados();
        mostrarAlertaEquipo('Colaborador registrado correctamente.');
    });

    document.getElementById('form-incidencia')?.addEventListener('submit', async e => {
        e.preventDefault();
        const { error } = await supabase.from('incidencias_y_ajustes').insert({
            empresa_id: empresaActual.id,
            empleado_id: document.getElementById('inc-empleado').value,
            tipo_incidencia: document.getElementById('inc-tipo').value,
            fecha_aplicacion: document.getElementById('inc-fecha').value,
            folio_oficial: document.getElementById('inc-folio').value.trim() || null,
            motivo: document.getElementById('inc-motivo').value.trim()
        });
        if (error) {
            alert(`Error: ${error.message}`);
            return;
        }
        e.target.reset();
        await cargarIncidencias();
    });

    document.getElementById('btn-descargar-excel')?.addEventListener('click', async () => {
        const alerta = document.getElementById('alerta-corte');
        alerta.classList.add('hidden');
        try {
            await exportarCorteExcel({
                supabase,
                empresa: empresaActual,
                empleados: empleadosLista,
                inicioVal: document.getElementById('corte-inicio').value,
                finVal: document.getElementById('corte-fin').value
            });
        } catch (err) {
            alerta.textContent = `Error al generar Excel: ${err.message}`;
            alerta.className = 'rounded-xl p-3 text-xs font-semibold bg-rose-50 border border-rose-200 text-rose-700';
            alerta.classList.remove('hidden');
        }
    });

    document.getElementById('btn-descargar-zip')?.addEventListener('click', async () => {
        try {
            await descargarPaqueteCierreZip({ supabase, empresa: empresaActual });
        } catch (err) {
            alert(`Error al generar ZIP: ${err.message}`);
        }
    });

    document.getElementById('form-login-admin')?.addEventListener('submit', async e => {
        e.preventDefault();
        const alerta = document.getElementById('login-alerta');
        alerta.classList.add('hidden');
        const { error } = await supabase.auth.signInWithPassword({
            email: document.getElementById('login-email').value.trim(),
            password: document.getElementById('login-password').value
        });
        if (error) {
            alerta.textContent = error.message;
            alerta.classList.remove('hidden');
            return;
        }
        window.location.reload();
    });

    document.getElementById('btn-cerrar-sesion')?.addEventListener('click', async () => {
        await supabase.auth.signOut();
        window.location.reload();
    });

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
        document.getElementById('vista-login').classList.remove('hidden');
        return;
    }

    document.getElementById('vista-login').classList.add('hidden');
    document.getElementById('vista-panel').classList.remove('hidden');
    document.getElementById('btn-cerrar-sesion').classList.remove('hidden');

    await cargarTodo();
}

iniciarAdmin();