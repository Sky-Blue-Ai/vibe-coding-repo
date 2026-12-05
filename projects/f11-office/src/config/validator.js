// S1a：空间配置 schema v1 的零依赖校验器。
//
// 只做「结构 + 静态几何 + 引用」校验：
//   - 字段类型、必填、枚举、未知字段
//   - id 在各自域内唯一
//   - defaultScene / 场景→区域→座位/互动物件引用完整
//   - 多边形、墙段、尺寸、spawn 是否落在场景内
//
// 不做语义校验：spawn 是否真的可走、座位 approach 是否可走、目的地是否可达，
// 都需要先构建碰撞网格与寻路，留给加载后的二次校验。
//
// 返回 { ok, errors: [{ path, message }] }；path 使用
// `scenes[0].zones[1].seats[2].id` 这样的下标路径，根节点为 `$`。

export const SUPPORTED_SCHEMA_VERSION = 1;

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const BUILDS = ['office', 'zones', 'roof', 'floor2'];
const BOUNDARIES = ['exterior', 'interior'];
const SEAT_AXES = ['x', 'z'];
const SEAT_STYLES = ['deskChair', 'armchair', 'bench', 'stool', 'patio'];
const FURNITURE_KINDS = ['counter', 'fridge'];
const INTERACT_KINDS = ['pulse', 'state'];
const INTERACT_ACTIONS = ['start', 'toggle'];
const AREA_EPSILON = 1e-9;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return String(value);
  return typeof value;
}

function error(errors, path, message) {
  errors.push({ path, message });
}

function joinPath(base, key) {
  return base ? `${base}.${key}` : key;
}

function checkUnknown(object, allowed, path, errors) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      error(errors, joinPath(path, key), `unknown field "${key}"`);
    }
  }
}

function stringField(object, key, path, errors) {
  const fieldPath = joinPath(path, key);
  if (!Object.hasOwn(object, key)) {
    error(errors, fieldPath, 'missing required field');
    return null;
  }
  const value = object[key];
  if (typeof value !== 'string') {
    error(errors, fieldPath, `expected a string, got ${describe(value)}`);
    return null;
  }
  if (value.trim() === '') {
    error(errors, fieldPath, 'must not be empty');
    return null;
  }
  return value;
}

function idField(object, key, path, errors) {
  const value = stringField(object, key, path, errors);
  if (value !== null && !ID_PATTERN.test(value)) {
    error(
      errors,
      joinPath(path, key),
      `id must start with a lowercase letter or digit and contain only [a-z0-9_-], got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

function numberField(object, key, path, errors) {
  const fieldPath = joinPath(path, key);
  if (!Object.hasOwn(object, key)) {
    error(errors, fieldPath, 'missing required field');
    return null;
  }
  const value = object[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    error(errors, fieldPath, `expected a finite number, got ${describe(value)}`);
    return null;
  }
  return value;
}

function positiveField(object, key, path, errors) {
  const value = numberField(object, key, path, errors);
  if (value !== null && value <= 0) {
    error(errors, joinPath(path, key), `must be greater than 0, got ${value}`);
    return null;
  }
  return value;
}

function optionalNumberField(object, key, path, errors) {
  if (!Object.hasOwn(object, key)) return null;
  return numberField(object, key, path, errors);
}

function optionalPositiveField(object, key, path, errors) {
  if (!Object.hasOwn(object, key)) return null;
  return positiveField(object, key, path, errors);
}

function optionalStringField(object, key, path, errors) {
  if (!Object.hasOwn(object, key)) return null;
  return stringField(object, key, path, errors);
}

function optionalIdField(object, key, path, errors) {
  if (!Object.hasOwn(object, key)) return null;
  return idField(object, key, path, errors);
}

function colorField(object, key, path, errors) {
  const value = stringField(object, key, path, errors);
  if (value !== null && !HEX_COLOR.test(value)) {
    error(errors, joinPath(path, key), `expected a 6-digit hex color like "#1a2b3c", got ${JSON.stringify(value)}`);
    return null;
  }
  return value;
}

function optionalColorField(object, key, path, errors) {
  if (!Object.hasOwn(object, key)) return null;
  return colorField(object, key, path, errors);
}

function objectField(object, key, path, errors) {
  const fieldPath = joinPath(path, key);
  if (!Object.hasOwn(object, key)) {
    error(errors, fieldPath, 'missing required field');
    return null;
  }
  const value = object[key];
  if (!isObject(value)) {
    error(errors, fieldPath, `expected an object, got ${describe(value)}`);
    return null;
  }
  return value;
}

function arrayField(object, key, path, errors) {
  const fieldPath = joinPath(path, key);
  if (!Object.hasOwn(object, key)) {
    error(errors, fieldPath, 'missing required field');
    return null;
  }
  const value = object[key];
  if (!Array.isArray(value)) {
    error(errors, fieldPath, `expected an array, got ${describe(value)}`);
    return null;
  }
  return value;
}

function validatePoint(value, path, errors) {
  if (!Array.isArray(value)) {
    error(errors, path, 'expected an [x, z] number pair');
    return null;
  }
  if (value.length !== 2) {
    error(errors, path, `expected exactly 2 coordinates [x, z], got ${value.length}`);
    return null;
  }
  let valid = true;
  for (let index = 0; index < 2; index += 1) {
    const coordinate = value[index];
    if (typeof coordinate !== 'number' || !Number.isFinite(coordinate)) {
      error(errors, `${path}[${index}]`, `expected a finite number, got ${describe(coordinate)}`);
      valid = false;
    }
  }
  return valid ? value : null;
}

function validateVector3(value, path, errors) {
  if (!Array.isArray(value)) {
    error(errors, path, 'expected an [x, y, z] number triple');
    return null;
  }
  if (value.length !== 3) {
    error(errors, path, `expected exactly 3 coordinates [x, y, z], got ${value.length}`);
    return null;
  }
  let valid = true;
  for (let index = 0; index < 3; index += 1) {
    const coordinate = value[index];
    if (typeof coordinate !== 'number' || !Number.isFinite(coordinate)) {
      error(errors, `${path}[${index}]`, `expected a finite number, got ${describe(coordinate)}`);
      valid = false;
    }
  }
  return valid ? value : null;
}

function polygonArea(polygon) {
  let area = 0;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    area += polygon[previous][0] * polygon[index][1] - polygon[index][0] * polygon[previous][1];
  }
  return Math.abs(area) / 2;
}

function validatePolygon(value, path, errors) {
  if (!Array.isArray(value)) {
    error(errors, path, 'expected an array of at least 3 [x, z] points');
    return null;
  }
  let valid = value.length >= 3;
  if (!valid) {
    error(errors, path, `polygon needs at least 3 points, got ${value.length}`);
  }
  for (let index = 0; index < value.length; index += 1) {
    if (validatePoint(value[index], `${path}[${index}]`, errors) === null) valid = false;
  }
  if (!valid) return null;
  const area = polygonArea(value);
  if (!(area > AREA_EPSILON)) {
    error(errors, path, `polygon area must be greater than 0, got ${area}`);
    return null;
  }
  return value;
}

function validateWall(value, path, errors) {
  if (!Array.isArray(value)) {
    error(errors, path, 'expected a wall segment [[x, z], [x, z]]');
    return null;
  }
  if (value.length !== 2) {
    error(errors, path, `wall segment needs exactly 2 points, got ${value.length}`);
    return null;
  }
  const start = validatePoint(value[0], `${path}[0]`, errors);
  const end = validatePoint(value[1], `${path}[1]`, errors);
  if (start === null || end === null) return null;
  if (Math.hypot(end[0] - start[0], end[1] - start[1]) <= AREA_EPSILON) {
    error(errors, path, 'wall segment must have non-zero length');
    return null;
  }
  return value;
}

// 包含边界的点在多边形内判定：spawn / 座位允许落在区域边线上。
function pointOnSegment([x, z], [ax, az], [bx, bz]) {
  const cross = (x - ax) * (bz - az) - (z - az) * (bx - ax);
  if (Math.abs(cross) > 1e-7) return false;
  const dot = (x - ax) * (bx - ax) + (z - az) * (bz - az);
  if (dot < -1e-7) return false;
  const squared = (bx - ax) ** 2 + (bz - az) ** 2;
  return dot <= squared + 1e-7;
}

function pointInPolygon([x, z], polygon) {
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    if (pointOnSegment([x, z], polygon[previous], polygon[index])) return true;
  }
  let enclosed = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const [ax, az] = polygon[index];
    const [bx, bz] = polygon[previous];
    if ((az > z) !== (bz > z) && x < ax + ((bx - ax) * (z - az)) / (bz - az)) {
      enclosed = !enclosed;
    }
  }
  return enclosed;
}

function registerUnique(ids, id, path, domain, errors) {
  if (id === null) return;
  if (ids.has(id)) {
    error(errors, path, `duplicate ${domain} id ${JSON.stringify(id)}; already declared at ${ids.get(id)}`);
    return;
  }
  ids.set(id, path);
}

function checkVersion(config, errors) {
  if (!Object.hasOwn(config, 'schemaVersion')) {
    error(errors, 'schemaVersion', `missing required field; expected the integer ${SUPPORTED_SCHEMA_VERSION}`);
    return null;
  }
  const version = config.schemaVersion;
  if (!Number.isInteger(version)) {
    error(errors, 'schemaVersion', `expected an integer schema version (${SUPPORTED_SCHEMA_VERSION}), got ${describe(version)}`);
    return null;
  }
  if (version !== SUPPORTED_SCHEMA_VERSION) {
    error(
      errors,
      'schemaVersion',
      `unsupported schemaVersion ${version}: this validator supports only schemaVersion ${SUPPORTED_SCHEMA_VERSION}; `
        + `regenerate the config for v${SUPPORTED_SCHEMA_VERSION} or upgrade the validator`,
    );
    return null;
  }
  return version;
}

function validateBrand(brand, errors) {
  if (!isObject(brand)) {
    error(errors, 'space.theme.brand', `expected an object, got ${describe(brand)}`);
    return;
  }
  checkUnknown(brand, ['name', 'logoText'], 'space.theme.brand', errors);
  stringField(brand, 'name', 'space.theme.brand', errors);
  stringField(brand, 'logoText', 'space.theme.brand', errors);
}

function validatePalette(palette, errors) {
  if (!isObject(palette)) {
    error(errors, 'space.theme.palette', `expected an object, got ${describe(palette)}`);
    return;
  }
  checkUnknown(palette, ['accent', 'background', 'surface', 'text'], 'space.theme.palette', errors);
  for (const key of ['accent', 'background', 'surface', 'text']) {
    colorField(palette, key, 'space.theme.palette', errors);
  }
}

function validateTheme(theme, errors) {
  if (!isObject(theme)) {
    error(errors, 'space.theme', `expected an object, got ${describe(theme)}`);
    return;
  }
  checkUnknown(theme, ['brand', 'palette'], 'space.theme', errors);
  const brand = objectField(theme, 'brand', 'space.theme', errors);
  if (brand !== null) validateBrand(brand, errors);
  const palette = objectField(theme, 'palette', 'space.theme', errors);
  if (palette !== null) validatePalette(palette, errors);
}

function validateSpaceMeta(config, errors) {
  if (!Object.hasOwn(config, 'space')) {
    error(errors, 'space', 'missing required field');
    return undefined;
  }
  const space = config.space;
  if (!isObject(space)) {
    error(errors, 'space', `expected an object, got ${describe(space)}`);
    return undefined;
  }
  checkUnknown(space, ['id', 'label', 'defaultScene', 'theme'], 'space', errors);
  idField(space, 'id', 'space', errors);
  stringField(space, 'label', 'space', errors);
  const defaultScene = stringField(space, 'defaultScene', 'space', errors);
  const theme = objectField(space, 'theme', 'space', errors);
  if (theme !== null) validateTheme(theme, errors);
  return { defaultScene };
}

function validateObstacles(obstacles, path, errors) {
  const ids = new Map();
  for (let index = 0; index < obstacles.length; index += 1) {
    const obstacle = obstacles[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(obstacle)) {
      error(errors, itemPath, `expected an object, got ${describe(obstacle)}`);
      continue;
    }
    checkUnknown(obstacle, ['id', 'x', 'z', 'width', 'depth', 'height', 'color'], itemPath, errors);
    const id = optionalIdField(obstacle, 'id', itemPath, errors);
    registerUnique(ids, id, `${itemPath}.id`, 'obstacle', errors);
    numberField(obstacle, 'x', itemPath, errors);
    numberField(obstacle, 'z', itemPath, errors);
    positiveField(obstacle, 'width', itemPath, errors);
    positiveField(obstacle, 'depth', itemPath, errors);
    optionalPositiveField(obstacle, 'height', itemPath, errors);
    optionalColorField(obstacle, 'color', itemPath, errors);
  }
}

function validateSeats(seats, path, sceneSeatIds, errors) {
  for (let index = 0; index < seats.length; index += 1) {
    const seat = seats[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(seat)) {
      error(errors, itemPath, `expected an object, got ${describe(seat)}`);
      continue;
    }
    checkUnknown(seat, ['id', 'x', 'z', 'facing', 'axis', 'label', 'height', 'style'], itemPath, errors);
    const id = idField(seat, 'id', itemPath, errors);
    registerUnique(sceneSeatIds, id, `${itemPath}.id`, 'seat', errors);
    numberField(seat, 'x', itemPath, errors);
    numberField(seat, 'z', itemPath, errors);
    const facing = numberField(seat, 'facing', itemPath, errors);
    if (facing !== null && facing !== 1 && facing !== -1) {
      error(errors, `${itemPath}.facing`, `facing must be 1 or -1, got ${facing}`);
    }
    if (Object.hasOwn(seat, 'axis')) {
      const axis = seat.axis;
      if (typeof axis !== 'string' || !SEAT_AXES.includes(axis)) {
        error(errors, `${itemPath}.axis`, `axis must be one of ${SEAT_AXES.join(', ')}, got ${describe(axis)}`);
      }
    }
    optionalStringField(seat, 'label', itemPath, errors);
    optionalPositiveField(seat, 'height', itemPath, errors);
    if (Object.hasOwn(seat, 'style')) {
      const style = seat.style;
      if (typeof style !== 'string' || !SEAT_STYLES.includes(style)) {
        error(errors, `${itemPath}.style`, `unknown seat style ${describe(style)}; expected one of ${SEAT_STYLES.join(', ')}`);
      }
    }
  }
}

function validateFurniture(furniture, path, errors) {
  const ids = new Map();
  for (let index = 0; index < furniture.length; index += 1) {
    const item = furniture[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(item)) {
      error(errors, itemPath, `expected an object, got ${describe(item)}`);
      continue;
    }
    checkUnknown(item, ['id', 'kind', 'x', 'z', 'width', 'depth', 'height', 'color'], itemPath, errors);
    const id = optionalIdField(item, 'id', itemPath, errors);
    registerUnique(ids, id, `${itemPath}.id`, 'furniture', errors);
    const kind = stringField(item, 'kind', itemPath, errors);
    if (kind !== null && !FURNITURE_KINDS.includes(kind)) {
      error(
        errors,
        `${itemPath}.kind`,
        `unknown furniture kind ${JSON.stringify(kind)}; expected one of ${FURNITURE_KINDS.join(', ')}`,
      );
    }
    numberField(item, 'x', itemPath, errors);
    numberField(item, 'z', itemPath, errors);
    positiveField(item, 'width', itemPath, errors);
    positiveField(item, 'depth', itemPath, errors);
    optionalPositiveField(item, 'height', itemPath, errors);
    optionalColorField(item, 'color', itemPath, errors);
  }
}

function validateLabels(labels, path, errors) {
  for (let index = 0; index < labels.length; index += 1) {
    const label = labels[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(label)) {
      error(errors, itemPath, `expected an object, got ${describe(label)}`);
      continue;
    }
    checkUnknown(label, ['text', 'x', 'z', 'width', 'color'], itemPath, errors);
    stringField(label, 'text', itemPath, errors);
    numberField(label, 'x', itemPath, errors);
    numberField(label, 'z', itemPath, errors);
    positiveField(label, 'width', itemPath, errors);
    colorField(label, 'color', itemPath, errors);
  }
}

function validateInteractables(interactables, path, sceneInteractableIds, errors) {
  for (let index = 0; index < interactables.length; index += 1) {
    const item = interactables[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(item)) {
      error(errors, itemPath, `expected an object, got ${describe(item)}`);
      continue;
    }
    checkUnknown(item, ['id', 'kind', 'label', 'center', 'actions', 'radius'], itemPath, errors);
    const id = idField(item, 'id', itemPath, errors);
    registerUnique(sceneInteractableIds, id, `${itemPath}.id`, 'interactable', errors);
    const kind = stringField(item, 'kind', itemPath, errors);
    if (kind !== null && !INTERACT_KINDS.includes(kind)) {
      error(
        errors,
        `${itemPath}.kind`,
        `unknown interactable kind ${JSON.stringify(kind)}; expected one of ${INTERACT_KINDS.join(', ')}`,
      );
    }
    stringField(item, 'label', itemPath, errors);
    if (Object.hasOwn(item, 'center')) {
      validatePoint(item.center, `${itemPath}.center`, errors);
    } else {
      error(errors, `${itemPath}.center`, 'missing required field');
    }
    const actions = arrayField(item, 'actions', itemPath, errors);
    if (actions !== null) {
      if (actions.length === 0) error(errors, `${itemPath}.actions`, 'must contain at least one action');
      for (let actionIndex = 0; actionIndex < actions.length; actionIndex += 1) {
        const action = actions[actionIndex];
        if (typeof action !== 'string' || !INTERACT_ACTIONS.includes(action)) {
          error(
            errors,
            `${itemPath}.actions[${actionIndex}]`,
            `unknown action ${describe(action)}; expected one of ${INTERACT_ACTIONS.join(', ')}`,
          );
          continue;
        }
        const expected = kind === 'pulse' ? 'start' : kind === 'state' ? 'toggle' : null;
        if (expected !== null && action !== expected) {
          error(
            errors,
            `${itemPath}.actions[${actionIndex}]`,
            `action ${JSON.stringify(action)} is not valid for kind ${JSON.stringify(kind)}; expected ${JSON.stringify(expected)}`,
          );
        }
      }
    }
    optionalPositiveField(item, 'radius', itemPath, errors);
  }
}

function validateMap(map, path, errors) {
  if (!isObject(map)) {
    error(errors, path, `expected an object, got ${describe(map)}`);
    return;
  }
  checkUnknown(map, ['fill', 'stroke'], path, errors);
  colorField(map, 'fill', path, errors);
  colorField(map, 'stroke', path, errors);
}

function validateDestination(destination, path, errors) {
  if (!isObject(destination)) {
    error(errors, path, `expected an object, got ${describe(destination)}`);
    return;
  }
  checkUnknown(destination, ['point', 'label'], path, errors);
  if (Object.hasOwn(destination, 'point')) {
    validatePoint(destination.point, `${path}.point`, errors);
  } else {
    error(errors, `${path}.point`, 'missing required field');
  }
  stringField(destination, 'label', path, errors);
}

function validateZone(zone, path, sceneIds, errors) {
  checkUnknown(
    zone,
    [
      'id', 'label', 'boundary', 'floor', 'walls', 'obstacles', 'seats',
      'furniture', 'labels', 'interactables', 'map', 'destination',
    ],
    path,
    errors,
  );

  const id = idField(zone, 'id', path, errors);
  registerUnique(sceneIds.zoneIds, id, `${path}.id`, 'zone', errors);
  stringField(zone, 'label', path, errors);

  const boundary = stringField(zone, 'boundary', path, errors);
  if (boundary !== null && !BOUNDARIES.includes(boundary)) {
    error(errors, `${path}.boundary`, `boundary must be one of ${BOUNDARIES.join(', ')}, got ${JSON.stringify(boundary)}`);
  }

  let floor = null;
  if (Object.hasOwn(zone, 'floor')) {
    floor = validatePolygon(zone.floor, `${path}.floor`, errors);
  } else {
    error(errors, `${path}.floor`, 'missing required field');
  }

  const walls = arrayField(zone, 'walls', path, errors);
  if (walls !== null) {
    for (let index = 0; index < walls.length; index += 1) {
      validateWall(walls[index], `${path}.walls[${index}]`, errors);
    }
  }

  const obstacles = arrayField(zone, 'obstacles', path, errors);
  if (obstacles !== null) validateObstacles(obstacles, `${path}.obstacles`, errors);

  const seats = arrayField(zone, 'seats', path, errors);
  if (seats !== null) validateSeats(seats, `${path}.seats`, sceneIds.seatIds, errors);

  const furniture = arrayField(zone, 'furniture', path, errors);
  if (furniture !== null) validateFurniture(furniture, `${path}.furniture`, errors);

  const labels = arrayField(zone, 'labels', path, errors);
  if (labels !== null) validateLabels(labels, `${path}.labels`, errors);

  const interactables = arrayField(zone, 'interactables', path, errors);
  if (interactables !== null) {
    validateInteractables(interactables, `${path}.interactables`, sceneIds.interactableIds, errors);
  }

  const map = objectField(zone, 'map', path, errors);
  if (map !== null) validateMap(map, `${path}.map`, errors);

  const destination = objectField(zone, 'destination', path, errors);
  if (destination !== null) validateDestination(destination, `${path}.destination`, errors);

  return floor;
}

function validateCamera(camera, path, errors) {
  if (!isObject(camera)) {
    error(errors, path, `expected an object, got ${describe(camera)}`);
    return;
  }
  checkUnknown(camera, ['floor', 'overview'], path, errors);
  if (Object.hasOwn(camera, 'floor')) {
    validatePolygon(camera.floor, `${path}.floor`, errors);
  } else {
    error(errors, `${path}.floor`, 'missing required field');
  }
  const overviewPath = `${path}.overview`;
  if (!Object.hasOwn(camera, 'overview')) {
    error(errors, overviewPath, 'missing required field');
    return;
  }
  const overview = camera.overview;
  if (!isObject(overview)) {
    error(errors, overviewPath, `expected an object, got ${describe(overview)}`);
    return;
  }
  checkUnknown(overview, ['target', 'position'], overviewPath, errors);
  if (Object.hasOwn(overview, 'target')) {
    validateVector3(overview.target, `${overviewPath}.target`, errors);
  } else {
    error(errors, `${overviewPath}.target`, 'missing required field');
  }
  if (Object.hasOwn(overview, 'position')) {
    validateVector3(overview.position, `${overviewPath}.position`, errors);
  } else {
    error(errors, `${overviewPath}.position`, 'missing required field');
  }
}

function validateScene(scene, path, sceneIds, errors) {
  checkUnknown(scene, ['id', 'label', 'spawn', 'spawnYaw', 'build', 'camera', 'zones'], path, errors);

  const id = idField(scene, 'id', path, errors);
  registerUnique(sceneIds.sceneIds, id, `${path}.id`, 'scene', errors);
  stringField(scene, 'label', path, errors);

  let spawn = null;
  if (Object.hasOwn(scene, 'spawn')) {
    spawn = validatePoint(scene.spawn, `${path}.spawn`, errors);
  } else {
    error(errors, `${path}.spawn`, 'missing required field');
  }
  numberField(scene, 'spawnYaw', path, errors);

  const build = stringField(scene, 'build', path, errors);
  if (build !== null && !BUILDS.includes(build)) {
    error(errors, `${path}.build`, `build must be one of ${BUILDS.join(', ')}, got ${JSON.stringify(build)}`);
  }

  const camera = objectField(scene, 'camera', path, errors);
  if (camera !== null) validateCamera(camera, `${path}.camera`, errors);

  const zones = arrayField(scene, 'zones', path, errors);
  if (zones === null) return;
  if (zones.length === 0) error(errors, `${path}.zones`, 'must contain at least one zone');

  const zoneFloors = [];
  for (let index = 0; index < zones.length; index += 1) {
    const zone = zones[index];
    const zonePath = `${path}.zones[${index}]`;
    if (!isObject(zone)) {
      error(errors, zonePath, `expected an object, got ${describe(zone)}`);
      continue;
    }
    const floor = validateZone(zone, zonePath, sceneIds, errors);
    if (floor !== null) zoneFloors.push(floor);
  }

  if (spawn !== null && zoneFloors.length > 0 && !zoneFloors.some(floor => pointInPolygon(spawn, floor))) {
    error(errors, `${path}.spawn`, 'must be inside at least one zone floor polygon of this scene');
  }
}

function validateScenes(config, errors) {
  if (!Object.hasOwn(config, 'scenes')) {
    error(errors, 'scenes', 'missing required field');
    return null;
  }
  const scenes = config.scenes;
  if (!Array.isArray(scenes)) {
    error(errors, 'scenes', `expected an array, got ${describe(scenes)}`);
    return null;
  }
  if (scenes.length === 0) error(errors, 'scenes', 'must contain at least one scene');

  const sceneIds = {
    sceneIds: new Map(),
    zoneIds: null,
    seatIds: null,
    interactableIds: null,
  };
  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index];
    const scenePath = `scenes[${index}]`;
    if (!isObject(scene)) {
      error(errors, scenePath, `expected an object, got ${describe(scene)}`);
      continue;
    }
    sceneIds.zoneIds = new Map();
    sceneIds.seatIds = new Map();
    sceneIds.interactableIds = new Map();
    validateScene(scene, scenePath, sceneIds, errors);
  }
  return sceneIds.sceneIds;
}

/**
 * 校验一个 v1 空间配置对象。
 * @param {unknown} config 已 JSON.parse 的配置对象。
 * @returns {{ ok: boolean, errors: Array<{ path: string, message: string }> }}
 */
export function validateSpace(config) {
  const errors = [];
  if (!isObject(config)) {
    error(errors, '$', `root must be a JSON object, got ${describe(config)}`);
    return { ok: false, errors };
  }

  const version = checkVersion(config, errors);
  // 版本不受支持时只返回版本错误：结构可能完全不同，继续校验只会产生误导性噪音。
  if (version === null) return { ok: false, errors };

  checkUnknown(config, ['schemaVersion', 'space', 'scenes'], '', errors);
  const space = validateSpaceMeta(config, errors);
  const sceneIds = validateScenes(config, errors);

  if (space?.defaultScene !== null && space?.defaultScene !== undefined && sceneIds !== null && sceneIds.size > 0) {
    if (!sceneIds.has(space.defaultScene)) {
      error(
        errors,
        'space.defaultScene',
        `references unknown scene ${JSON.stringify(space.defaultScene)}; declared scenes: ${[...sceneIds.keys()].join(', ')}`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

/** 把 errors 格式化为多行文本，便于 CLI / 测试输出。 */
export function formatErrors(errors) {
  return errors.map(({ path, message }) => `${path}: ${message}`).join('\n');
}

export default validateSpace;