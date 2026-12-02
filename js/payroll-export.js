// ============================================================================
// TIKO - TU ASISTENCIA, EN ORDEN
// Archivo: js/payroll-export.js
// Descripción: Exportación Excel (IMSS / NETO / Auditoría LFT) y paquete ZIP
// ============================================================================

import * as XLSX from 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
import JSZip from 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm';

function formatearFechaHoraMX(isoString) {
    if (!isoString) return '';
    return new Date(isoString).toLocaleString('es-MX', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
}

function sanitizarNombreArchivo(texto) {
    return (texto || 'Empresa')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_');
}

/**
 * Construye el libro de Excel con las 3 pestañas (IMSS, NETO y Auditoría LFT).
 */
function construirLibroExcel({ empresa, inicioTexto, finTexto, empleados, checadas, incidencias }) {
    const wb = XLSX.utils.book_new();

    const filasIMSS = [];
    const filasNETO = [];

    empleados.forEach(emp => {
        const entradas = checadas.filter(c => c.empleado_id === emp.id && c.tipo_evento === 'ENTRADA');
        const salidas = checadas.filter(c => c.empleado_id === emp.id && c.tipo_evento === 'SALIDA');
        const incs = incidencias.filter(i => i.empleado_id === emp.id);

        const diasLaborados = entradas.length;
        const faltas = incs.filter(i => i.tipo_incidencia === 'F').length;
        const justificadas = incs.filter(i => i.tipo_incidencia === 'J').length;
        const incapacidades = incs.filter(i => i.tipo_incidencia === 'INC').length;
        const vacaciones = incs.filter(i => i.tipo_incidencia === 'VAC').length;

        const foliosOficiales = incs
            .filter(i => i.folio_oficial)
            .map(i => `${i.tipo_incidencia}: ${i.folio_oficial}`)
            .join(' | ');

        const notasIncidencias = incs
            .map(i => `[${i.fecha_aplicacion}] ${i.tipo_incidencia}: ${i.motivo}`)
            .join(' ; ');

        const retardosCount = entradas.filter(e => (e.minutos_retardo || 0) > 0).length;
        const minutosRetardoTotal = entradas.reduce((acc, e) => acc + (e.minutos_retardo || 0), 0);

        const minutosExtraAprobados = salidas
            .filter(s => s.estatus_hora_extra === 'AUTORIZADA')
            .reduce((acc, s) => acc + (s.minutos_excedentes || 0), 0);

        const horasExtraAprobadas = Number((minutosExtraAprobados / 60).toFixed(2));

        if (emp.esquema_nomina === 'IMSS') {
            filasIMSS.push({
                'Colaborador': emp.nombre_completo,
                'Teléfono': emp.telefono,
                'Sucursal': emp.sucursales?.nombre || 'Matriz',
                'Turno': emp.turnos?.nombre || 'General',
                'Días Laborados': diasLaborados,
                'Faltas Injustificadas (F)': faltas,
                'Faltas Justificadas (J)': justificadas,
                'Incapacidades (INC)': incapacidades,
                'Vacaciones (VAC)': vacaciones,
                'Folios IMSS / Respaldo': foliosOficiales || 'N/A',
                'Total Retardos': retardosCount,
                'Minutos Retardo Acum.': minutosRetardoTotal,
                'Horas Extra Aprobadas': horasExtraAprobadas,
                'Detalle Incidencias': notasIncidencias || 'Sin incidencias'
            });
        } else {
            filasNETO.push({
                'Colaborador': emp.nombre_completo,
                'Teléfono': emp.telefono,
                'Modalidad': emp.modalidad_trabajo === 'RUTA' ? 'En Ruta' : (emp.sucursales?.nombre || 'Matriz'),
                'Días Laborados': diasLaborados,
                'Faltas (F)': faltas,
                'Retardos (Cantidad)': retardosCount,
                'Horas Extra Aprobadas': horasExtraAprobadas,
                'Observaciones': notasIncidencias || 'Sin observaciones'
            });
        }
    });

    // Pestaña 1: Plantilla Formal IMSS
    const wsIMSS = XLSX.utils.json_to_sheet(
        filasIMSS.length > 0
            ? filasIMSS
            : [{ Mensaje: `Sin colaboradores en esquema IMSS (${inicioTexto} al ${finTexto})` }]
    );
    wsIMSS['!cols'] = [
        { wch: 28 }, { wch: 14 }, { wch: 16 }, { wch: 16 },
        { wch: 15 }, { wch: 22 }, { wch: 20 }, { wch: 18 },
        { wch: 16 }, { wch: 22 }, { wch: 14 }, { wch: 20 },
        { wch: 20 }, { wch: 40 }
    ];
    XLSX.utils.book_append_sheet(wb, wsIMSS, 'Nomina_IMSS');

    // Pestaña 2: Esquema Operativo NETO
    const wsNETO = XLSX.utils.json_to_sheet(
        filasNETO.length > 0
            ? filasNETO
            : [{ Mensaje: `Sin colaboradores en esquema NETO (${inicioTexto} al ${finTexto})` }]
    );
    wsNETO['!cols'] = [
        { wch: 28 }, { wch: 14 }, { wch: 18 }, { wch: 15 },
        { wch: 12 }, { wch: 18 }, { wch: 20 }, { wch: 40 }
    ];
    XLSX.utils.book_append_sheet(wb, wsNETO, 'Pago_Neto');

    // Pestaña 3: Bitácora Inmutable para Defensa Laboral (Arts. 784 y 804 LFT)
    const mapaEmpleados = Object.fromEntries(empleados.map(e => [e.id, e]));
    const filasAuditoria = checadas.map(c => {
        const emp = mapaEmpleados[c.empleado_id] || {};
        return {
            'Fecha y Hora Servidor': formatearFechaHoraMX(c.fecha_hora_servidor),
            'Fecha y Hora Dispositivo': formatearFechaHoraMX(c.fecha_hora_dispositivo),
            'Colaborador': emp.nombre_completo || c.empleado_id,
            'Esquema': emp.esquema_nomina || '-',
            'Movimiento': c.tipo_evento,
            'Retardo (min)': c.minutos_retardo || 0,
            'Motivo Retardo / Nota': c.nota_obligatoria || '',
            'Autorizado Por': c.autorizado_por || '',
            'Min. Excedentes': c.minutos_excedentes || 0,
            'Estatus Hora Extra': c.estatus_hora_extra,
            'Actividad Hora Extra': c.motivo_hora_extra || '',
            'Geocerca Válida': c.dentro_geocerca ? 'SÍ' : 'FUERA DE RANGO',
            'Ref. Quetza GEO': c.quetza_geo_ref || '',
            'Modo Offline': c.es_offline ? 'SÍ' : 'NO',
            'Contingencia': c.es_contingencia_supervisor ? 'SÍ' : 'NO',
            'Sello SHA-256': c.hash_integridad
        };
    });

    const wsAuditoria = XLSX.utils.json_to_sheet(
        filasAuditoria.length > 0
            ? filasAuditoria
            : [{ Mensaje: 'Sin movimientos registrados en el rango seleccionado' }]
    );
    wsAuditoria['!cols'] = [
        { wch: 20 }, { wch: 20 }, { wch: 26 }, { wch: 10 },
        { wch: 16 }, { wch: 13 }, { wch: 32 }, { wch: 20 },
        { wch: 15 }, { wch: 20 }, { wch: 28 }, { wch: 15 },
        { wch: 18 }, { wch: 12 }, { wch: 13 }, { wch: 66 }
    ];
    XLSX.utils.book_append_sheet(wb, wsAuditoria, 'Auditoria_LFT');

    return wb;
}

/**
 * Descarga el reporte Excel de corte flexible para el contador.
 */
export async function exportarCorteExcel({ supabase, empresa, empleados, inicioVal, finVal }) {
    if (!inicioVal || !finVal) {
        throw new Error('Selecciona la fecha y hora de inicio y fin del corte.');
    }

    const inicioISO = new Date(inicioVal).toISOString();
    const finISO = new Date(finVal).toISOString();
    const inicioFecha = inicioVal.slice(0, 10);
    const finFecha = finVal.slice(0, 10);

    const [resChec, resInc] = await Promise.all([
        supabase.from('checadas').select('*')
            .eq('empresa_id', empresa.id)
            .gte('fecha_hora_servidor', inicioISO)
            .lte('fecha_hora_servidor', finISO)
            .order('fecha_hora_servidor', { ascending: true }),
        supabase.from('incidencias_y_ajustes').select('*')
            .eq('empresa_id', empresa.id)
            .gte('fecha_aplicacion', inicioFecha)
            .lte('fecha_aplicacion', finFecha)
            .is('eliminado_en', null)
            .order('fecha_aplicacion', { ascending: true })
    ]);

    if (resChec.error) throw resChec.error;
    if (resInc.error) throw resInc.error;

    const wb = construirLibroExcel({
        empresa,
        inicioTexto: inicioFecha,
        finTexto: finFecha,
        empleados,
        checadas: resChec.data || [],
        incidencias: resInc.data || []
    });

    const nombreLimpio = sanitizarNombreArchivo(empresa.nombre_comercial);
    const archivo = `TIKO_Prenomina_${nombreLimpio}_${inicioFecha}_al_${finFecha}.xlsx`;
    XLSX.writeFile(wb, archivo);
}

/**
 * Genera el Paquete de Cierre (.zip) con todo el historial legal de la empresa.
 */
export async function descargarPaqueteCierreZip({ supabase, empresa }) {
    const [resEmp, resChec, resInc] = await Promise.all([
        supabase.from('empleados').select('*, turnos(nombre), sucursales(nombre)')
            .eq('empresa_id', empresa.id),
        supabase.from('checadas').select('*')
            .eq('empresa_id', empresa.id)
            .order('fecha_hora_servidor', { ascending: true }),
        supabase.from('incidencias_y_ajustes').select('*')
            .eq('empresa_id', empresa.id)
            .order('fecha_aplicacion', { ascending: true })
    ]);

    if (resEmp.error) throw resEmp.error;
    if (resChec.error) throw resChec.error;
    if (resInc.error) throw resInc.error;

    const empleadosTodos = resEmp.data || [];
    const checadasTodas = resChec.data || [];
    const incidenciasTodas = resInc.data || [];

    const wb = construirLibroExcel({
        empresa,
        inicioTexto: 'Historico_Completo',
        finTexto: new Date().toISOString().slice(0, 10),
        empleados: empleadosTodos,
        checadas: checadasTodas,
        incidencias: incidenciasTodas
    });

    const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

    const manifiestoLegal = {
        sistema: 'TIKO - Tu asistencia, en orden',
        empresa: empresa.nombre_comercial,
        rfc: empresa.rfc || null,
        fecha_exportacion: new Date().toISOString(),
        total_colaboradores: empleadosTodos.length,
        total_checadas_selladas: checadasTodas.length,
        total_incidencias: incidenciasTodas.length,
        nota_legal: 'Respaldo íntegro generado conforme a los artículos 784 y 804 de la Ley Federal del Trabajo.'
    };

    const zip = new JSZip();
    const nombreLimpio = sanitizarNombreArchivo(empresa.nombre_comercial);
    zip.file(`TIKO_Historico_${nombreLimpio}.xlsx`, excelBuffer);
    zip.file('manifiesto_integridad.json', JSON.stringify(manifiestoLegal, null, 2));

    const blobZip = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blobZip);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `TIKO_Respaldo_Legal_${nombreLimpio}.zip`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
}