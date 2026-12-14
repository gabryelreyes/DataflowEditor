/** Shown on first start, before anything has been saved in the browser. */
export const SAMPLE_NAME = 'robot-navigation.yaml'

export const SAMPLE_YAML = `# Robot navigation data flow (sample)
#
# Each node lists the ports it produces and the ports it requires. A port is
# written \`name: type\`, or as just the type when one of a kind is enough.
# Wires go under \`wires:\` as \`input: output\`. An input without a wire is
# open: the canvas suggests every output of its type.

types:
  imu_data: { color: "#4fc3f7" }
  gps_fix: { color: "#81c784" }
  wheel_ticks: { color: "#ffb74d" }
  pose: { color: "#ba68c8" }
  map: { color: "#4db6ac" }
  path: { color: "#f06292" }
  velocity_cmd: { color: "#fff176" }
  diagnostics: { color: "#e57373" }

nodes:
  imu: { produces: [imu_data] }
  gps: { produces: [gps_fix] }
  wheel_encoder: { produces: [wheel_ticks] }
  map_server: { produces: [map] }

  odometry:
    requires: [wheel_ticks, imu_data]
    produces: [pose]

  gps_localizer:
    requires: [gps_fix, imu_data] # imu_data: one candidate, not wired yet
    produces: [pose]

  # Two inputs of the same type: the names tell them apart.
  fusion:
    requires: { pose_odom: pose, pose_gps: pose }
    produces: [pose]

  planner:
    requires: [pose, map] # pose: three candidates
    produces: [path]

  controller:
    requires: [path, pose]
    produces: [velocity_cmd]

  logger:
    requires: [velocity_cmd, diagnostics] # nobody produces diagnostics

wires:
  odometry.wheel_ticks: wheel_encoder.wheel_ticks
  odometry.imu_data: imu.imu_data
  gps_localizer.gps_fix: gps.gps_fix
  fusion.pose_odom: odometry.pose
  fusion.pose_gps: gps_localizer.pose
  planner.map: map_server.map
  controller.path: planner.path
  controller.pose: fusion.pose
  logger.velocity_cmd: controller.velocity_cmd
`

export const STARTER_NAME = 'untitled.yaml'

export const STARTER_YAML = `# Each node lists the ports it produces and the ports it requires.
# Wire an input on the canvas, or here under \`wires:\` as \`input: output\`.

nodes:
  source:
    produces: [data]

  sink:
    requires: [data]
`
