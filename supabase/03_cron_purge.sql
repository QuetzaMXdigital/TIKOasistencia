-- ============================================================================
-- TIKO - TU ASISTENCIA, EN ORDEN
-- Archivo: supabase/03_cron_purge.sql
-- Descripción: Purga automática a los 31 días de empresas canceladas y
--              colaboradores dados de baja (pg_cron).
-- ============================================================================

-- 1. Habilitar extensión de tareas programadas en Supabase
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;

-- 2. Función de limpieza en orden de llaves foráneas
CREATE OR REPLACE FUNCTION public.purgar_cuentas_vencidas_31d()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $func$
DECLARE
    v_limite TIMESTAMPTZ := now() - INTERVAL '31 days';
    v_empresas_ids UUID[];
    v_empleados_ids UUID[];
    v_del_credenciales INT := 0;
    v_del_incidencias INT := 0;
    v_del_checadas INT := 0;
    v_del_empleados INT := 0;
    v_del_empresas INT := 0;
BEGIN
    -- A) Identificar empresas canceladas o eliminadas hace más de 31 días
    SELECT COALESCE(array_agg(e.id), '{}')
    INTO v_empresas_ids
    FROM empresas e
    WHERE (
        (to_jsonb(e)->>'eliminado_en') IS NOT NULL
        AND (to_jsonb(e)->>'eliminado_en')::TIMESTAMPTZ <= v_limite
    )
    OR (
        (to_jsonb(e)->>'cancelado_en') IS NOT NULL
        AND (to_jsonb(e)->>'cancelado_en')::TIMESTAMPTZ <= v_limite
    );

    -- B) Identificar colaboradores dados de baja o eliminados hace más de 31 días
    --    (incluye también a todos los colaboradores pertenecientes a empresas vencidas)
    SELECT COALESCE(array_agg(emp.id), '{}')
    INTO v_empleados_ids
    FROM empleados emp
    WHERE emp.empresa_id = ANY(v_empresas_ids)
       OR (emp.estatus = 'baja' AND emp.fecha_baja IS NOT NULL AND emp.fecha_baja <= v_limite)
       OR (emp.eliminado_en IS NOT NULL AND emp.eliminado_en <= v_limite);

    -- 1. Purgar huellas biométricas (credenciales_webauthn)
    IF array_length(v_empleados_ids, 1) IS NOT NULL THEN
        DELETE FROM credenciales_webauthn
        WHERE empleado_id = ANY(v_empleados_ids);
        GET DIAGNOSTICS v_del_credenciales = ROW_COUNT;

        -- 2. Purgar incidencias y ajustes
        DELETE FROM incidencias_y_ajustes
        WHERE empleado_id = ANY(v_empleados_ids)
           OR empresa_id = ANY(v_empresas_ids);
        GET DIAGNOSTICS v_del_incidencias = ROW_COUNT;

        -- 3. Purgar registros de asistencia
        DELETE FROM checadas
        WHERE empleado_id = ANY(v_empleados_ids)
           OR empresa_id = ANY(v_empresas_ids);
        GET DIAGNOSTICS v_del_checadas = ROW_COUNT;

        -- 4. Purgar fichas de colaboradores
        DELETE FROM empleados
        WHERE id = ANY(v_empleados_ids);
        GET DIAGNOSTICS v_del_empleados = ROW_COUNT;
    END IF;

    -- 5. Purgar estructura y cuenta de empresas vencidas
    IF array_length(v_empresas_ids, 1) IS NOT NULL THEN
        DELETE FROM turnos WHERE empresa_id = ANY(v_empresas_ids);
        DELETE FROM sucursales WHERE empresa_id = ANY(v_empresas_ids);
        DELETE FROM empresas WHERE id = ANY(v_empresas_ids);
        GET DIAGNOSTICS v_del_empresas = ROW_COUNT;
    END IF;

    RETURN jsonb_build_object(
        'ejecutado_en', now(),
        'corte_31_dias', v_limite,
        'empresas_purgadas', v_del_empresas,
        'empleados_purgados', v_del_empleados,
        'credenciales_purgadas', v_del_credenciales,
        'checadas_purgadas', v_del_checadas,
        'incidencias_purgadas', v_del_incidencias
    );
END;
$func$;

-- Restringir ejecución directa solo a roles internos de servidor
REVOKE ALL ON FUNCTION public.purgar_cuentas_vencidas_31d() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purgar_cuentas_vencidas_31d() TO postgres, service_role;

-- 3. Programar ejecución diaria a las 03:30 UTC (09:30 PM hora centro de México)
SELECT cron.unschedule('tiko-purga-31-dias')
WHERE EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'tiko-purga-31-dias'
);

SELECT cron.schedule(
    'tiko-purga-31-dias',
    '30 3 * * *',
    $$SELECT public.purgar_cuentas_vencidas_31d();$$
);