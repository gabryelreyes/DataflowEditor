/** Shown on first start, before anything has been saved in the browser. */
export const SAMPLE_NAME = 'robot-navigation.yaml'

export const SAMPLE_YAML = `# Robot navigation data flow (sample)
#
# Each node lists the types it produces and the types it requires.
# A requirement is wired by naming its producer: \`type: node\`.
# Leave it empty and the canvas suggests every node that produces the type.

types:
  imu_data:     { color: "#4fc3f7" }
  gps_fix:      { color: "#81c784" }
  wheel_ticks:  { color: "#ffb74d" }
  pose:         { color: "#ba68c8" }
  map:          { color: "#4db6ac" }
  path:         { color: "#f06292" }
  velocity_cmd: { color: "#fff176" }
  diagnostics:  { color: "#e57373" }

nodes:
  imu:           { produces: [imu_data] }
  gps:           { produces: [gps_fix] }
  wheel_encoder: { produces: [wheel_ticks] }
  map_server:    { produces: [map] }

  odometry:
    requires:
      wheel_ticks: wheel_encoder
      imu_data: imu
    produces: [pose]

  gps_localizer:
    requires:
      gps_fix: gps
      imu_data:              # one candidate, not confirmed yet
    produces: [pose]

  planner:
    requires:
      pose:                  # two candidates: odometry, gps_localizer
      map: map_server
    produces: [path]

  controller:
    requires:
      path: planner
      pose: odometry
    produces: [velocity_cmd]

  logger:
    requires:
      velocity_cmd: controller
      diagnostics:           # nobody produces this
`

export const STARTER_NAME = 'untitled.yaml'

export const STARTER_YAML = `# Each node lists the types it produces and the types it requires.
# Wire a requirement on the canvas, or here as \`type: node\`.

nodes:
  source:
    produces: [data]

  sink:
    requires: [data]
`
