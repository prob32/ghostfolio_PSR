/**
 * Fork (prob32/ghostfolio_PSR): reads the memory of Ghostfolio, of its
 * container and of the host. A value which cannot be read is left out, e.g.
 * the limit of a container without one.
 */
import { Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { getHeapStatistics } from 'node:v8';

import {
  MemorySnapshot,
  parseCgroupBytes,
  parseInactiveFileBytes,
  parseMemAvailableMb
} from './pat-api.helper';

const BYTES_PER_MB = 1024 * 1024;
const CGROUP_DIRECTORY = '/sys/fs/cgroup';

@Injectable()
export class PatMemoryProbeService {
  public async read(): Promise<MemorySnapshot> {
    const { heap_size_limit, used_heap_size } = getHeapStatistics();

    const snapshot: MemorySnapshot = {
      heapLimitMb: heap_size_limit / BYTES_PER_MB,
      heapUsedMb: used_heap_size / BYTES_PER_MB
    };

    const [current, max, stat, meminfo] = await Promise.all([
      readText(`${CGROUP_DIRECTORY}/memory.current`),
      readText(`${CGROUP_DIRECTORY}/memory.max`),
      readText(`${CGROUP_DIRECTORY}/memory.stat`),
      // Without lxcfs, a container sees the memory of the host here
      readText('/proc/meminfo')
    ]);

    const currentBytes = current ? parseCgroupBytes(current) : undefined;
    const maxBytes = max ? parseCgroupBytes(max) : undefined;

    if (currentBytes !== undefined && maxBytes !== undefined) {
      const inactiveFileBytes = stat ? parseInactiveFileBytes(stat) : 0;

      snapshot.cgroupLimitMb = maxBytes / BYTES_PER_MB;
      snapshot.cgroupUsedMb =
        Math.max(currentBytes - inactiveFileBytes, 0) / BYTES_PER_MB;
    }

    const hostAvailableMb = meminfo ? parseMemAvailableMb(meminfo) : undefined;

    if (hostAvailableMb !== undefined) {
      snapshot.hostAvailableMb = hostAvailableMb;
    }

    return snapshot;
  }
}

async function readText(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}
