import { apiClient } from '../client';
import type { ToolListResponse } from '../../types/api';

export const toolsApi = {
  list: (signal?: AbortSignal) =>
    apiClient.get<ToolListResponse>('/api/tools', { signal }),
};
