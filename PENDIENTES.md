# Pendientes — Progreso Gym

Este documento registra las mejoras y migraciones de datos acordadas para implementar más adelante. Las ideas que se vayan agregando desde la pestaña **Ideas** de la app se guardan además en `data/ideas.json`.

---

## 1. Importación de datos históricos del Excel (`Progreso gym`)

- **Origen**: Google Sheets [`Progreso gym`](https://docs.google.com/spreadsheets/d/1EJ5PvYhLKQLOCVuBtwo-crNcUVDvNRGNQ9i9w5YPPqg/edit?usp=drivesdk).
- **Alcance pendiente**:
  - Importar únicamente las hojas propias del gym (principalmente `Javi gym`, confirmando antes si alguna otra hoja contiene registros propios).
  - **Importante — no todas las hojas son propias**: el archivo incluye hojas de otras personas (`Gab Gym`, `Santi Gym`, `Tomi Jim`, `Edu Gym`, etc.) y hojas fuera del gym (`Obsolete Ear Training`, `Estudio`, `Leer`, `Promedio Javi facu`). No importar datos de terceros.
  - Revisar el formato específico de `Javi gym` (bloques por ejercicio con filas de `reps` y `kg`, notaciones de mancuernas como `M5cl`, `M8cl`, `M10g`, y fechas/semanas) para normalizarlo al esquema de `data/workouts.json` sin duplicar sesiones que ya vinieron de WhatsApp.

## 2. Asignación de gimnasio / sede a sesiones faltantes

- **Situación actual**: en `data/workouts.json` hay **171 sesiones sin sede** (de 201 totales) que quedaron con `gym: ""`.
- **Pendiente**:
  - Armar una funcionalidad visual y ágil para recorrer esas sesiones (por ejemplo, agrupadas por rango de fechas o línea de tiempo) y asignarles su gimnasio en pocos clics o en lote.
  - Permitir también unificar/renombrar sedes existentes si hace falta.

## 3. Ventaja mecánica y relación de poleas

- **Problema detectado**: en algunos entrenamientos se usaron poleas con distintas ventajas mecánicas (por ejemplo 1:1 vs 2:1 o máquinas con polea doble), lo que genera saltos artificiales muy grandes en los kilos registrados entre un entrenamiento y el siguiente.
- **Pendiente**:
  - Agregar metadatos por ejercicio/sede o por serie (ej. factor de polea / ventaja mecánica o nota estructurada de máquina) para registrar esa diferencia.
  - Mostrar en los gráficos de **Progreso** el peso real o normalizado (o marcar cambios de polea/sede) para que la curva de evolución refleje el progreso real y no un salto de máquina.

## 4. Herramienta visual para limpieza y visualización cómoda de datos

- **Pendiente**:
  - Crear un panel o modo de edición visual para detectar anomalías (saltos bruscos de peso, nombres de ejercicios duplicados o variantes, sesiones sin sede, fechas dudosas) y corregirlas fácil y visualmente desde la app.
  - Mejorar la visualización general de los datos históricos para explorarlos de forma más cómoda (comparativas por sede/máquina, resúmenes por período, filtros avanzados).
