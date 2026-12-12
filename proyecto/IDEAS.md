# Ideas y Mejoras Futuras — Comuna Rider

- **Notificaciones Push Web (PWA):** Avisos en tiempo real cuando un administrador publica un aviso urgente, aprueba/rechaza una foto de perfil o cuando alguien solicita un turno cedido.
- **Filtros por Barrio en Feria:** Filtrado rápido adicional en «Mulitas emprendedoras» por zona de entrega (Centro, Alto Comedero, Cuyaya, Chijra, Palpalá).
- **Confirmación de Expiración o Reactivación de Turnos:** Recordatorio visual automático en "Mis horarios" minutos antes de que venza el bloque publicado.
- **Búsqueda de Alerta Cercana:** Indicador de distancia aproximada desde la ubicación GPS actual del rider hasta el pin de alerta en el mapa.
- **Carga Rápida de Controles (Puntos Frecuentes + Intérprete IA de WhatsApp):** Herramienta exclusiva en `/moderador` para pegar mensajes de WhatsApp o elegir esquinas frecuentes en 1 toque, con vista previa en mini-mapa, redacción de PII, detección de duplicados/controles levantados y confirmación humana obligatoria *(Design Doc validado en [`PLAN_CARGA_RAPIDA_CONTROLES.md`](./PLAN_CARGA_RAPIDA_CONTROLES.md))*.
- **Copiloto de Moderación IA (Etapa futura en `/moderador`):** Asistencia con modelo rápido (`gemini-2.5-flash` / `flash-lite` vía API de servidor, siempre con decisión final del Admin) enfocada en 3 frentes:
  - **Control preventivo de lo que se carga:** detectar insultos, posibles estafas o datos personales (teléfonos/DNIs) colados en Feria, Notas de Lugares y Clientes Conflictivos, marcando alertas `🟡 Revisar` sin frenar a usuarios normales.
  - **Triaje de reportes comunitarios (`flag`):** cruzar publicación + motivo del reporte para resumir en 1 línea y priorizar los casos más urgentes.
  - **Detección de comportamiento inusual y mejora continua:** revisar patrones agregados en Supabase (cuentas con muchas alertas descartadas por *"Ya se fue"*, ráfagas raras, picos en `client_error_logs` y esquinas nuevas repetidas para sumar a Puntos Frecuentes) en un resumen periódico para el Super Admin.
