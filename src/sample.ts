/** Shown on first start, before anything has been saved in the browser. */
export const SAMPLE_NAME = 'robot-navigation.yaml'

export const SAMPLE_YAML = `# Robot navigation data flow (sample)
#
# Each node lists the ports it produces and the ports it requires, each as
# \`name: type\`. Wires go under \`wires:\` as \`input: output\`. An input
# without a wire is open: the canvas suggests every output of its type.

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
  imu: { produces: { data: imu_data } }
  gps: { produces: { fix: gps_fix } }
  wheel_encoder: { produces: { ticks: wheel_ticks } }
  map_server: { produces: { map: map } }

  odometry:
    requires: { imu: imu_data, ticks: wheel_ticks }
    produces: { pose: pose }

  gps_localizer:
    requires: { fix: gps_fix, imu: imu_data } # imu: one candidate, not wired yet
    produces: { pose: pose }

  # Two inputs of the same type: the names tell them apart.
  fusion:
    requires: { pose_gps: pose, pose_odom: pose }
    produces: { pose: pose }

  planner:
    requires: { map: map, pose: pose } # pose: three candidates
    produces: { path: path }

  controller:
    requires: { path: path, pose: pose }
    produces: { cmd: velocity_cmd }

  logger:
    requires: { cmd: velocity_cmd, diagnostics: diagnostics } # nobody produces diagnostics

wires:
  odometry.ticks: wheel_encoder.ticks
  odometry.imu: imu.data
  gps_localizer.fix: gps.fix
  fusion.pose_odom: odometry.pose
  fusion.pose_gps: gps_localizer.pose
  planner.map: map_server.map
  controller.path: planner.path
  controller.pose: fusion.pose
  logger.cmd: controller.cmd

groups:
  sensors: [imu, gps, wheel_encoder]
`

export const STARTER_NAME = 'untitled.yaml'

export const STARTER_YAML = `# Each node lists the ports it produces and the ports it requires, as \`name: type\`.
# Wire an input on the canvas, or here under \`wires:\` as \`input: output\`.

nodes:
  source:
    produces: { out: data }

  sink:
    requires: { in: data }
`
