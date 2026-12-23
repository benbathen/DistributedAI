export type UserRole = 'user' | 'admin';

export interface UserPublic {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  creditBalance: number;
  disabled: boolean;
  createdAt: string;
}

export type ModelModality = 'text' | 'audio' | 'image';
export type InferenceEngineType = 'webllm' | 'planned';

export interface ModelCatalogEntry {
  id: string;
  name: string;
  family: string;
  modality: ModelModality;
  parameterCount: string;
  quantization: string;
  vramRequiredMb: number;
  approxDownloadMb: number;
  contextWindow: number;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  supported: boolean;
  enabled: boolean;
  disabledReason?: string | null;
  engineType: InferenceEngineType;
  notes: string;
}

export const CREDIT_ECONOMY = {
  SIGNUP_BONUS: 100,
  JOB_COST: 10,
  WORKER_REWARD: 8,
  PLATFORM_FEE: 2,
  LOCAL_COST: 0,
} as const;

export const INITIAL_MODEL_CATALOG: ModelCatalogEntry[] = [
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    name: 'Qwen 2.5 0.5B Instruct (q4f16)',
    family: 'Qwen',
    modality: 'text',
    parameterCount: '0.5B',
    quantization: 'q4f16_1',
    vramRequiredMb: 944.62,
    approxDownloadMb: 380,
    contextWindow: 4096,
    license: 'Apache-2.0',
    licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    sourceUrl: 'https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    supported: true,
    enabled: true,
    engineType: 'webllm',
    notes:
      'Lightweight instruction-tuned model verified in WebLLM prebuiltAppConfig. Fast download and low VRAM footprint for broad GPU compatibility.',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    name: 'Qwen 2.5 1.5B Instruct (q4f16)',
    family: 'Qwen',
    modality: 'text',
    parameterCount: '1.5B',
    quantization: 'q4f16_1',
    vramRequiredMb: 1629.75,
    approxDownloadMb: 950,
    contextWindow: 4096,
    license: 'Apache-2.0',
    licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    sourceUrl: 'https://huggingface.co/mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    supported: true,
    enabled: true,
    engineType: 'webllm',
    notes:
      'Higher-quality instruction-tuned model verified in WebLLM prebuiltAppConfig. Recommended for GPUs with 2 GB+ available VRAM and shader-f16.',
  },
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
    name: 'Qwen 2.5 0.5B Instruct (q4f32)',
    family: 'Qwen',
    modality: 'text',
    parameterCount: '0.5B',
    quantization: 'q4f32_1',
    vramRequiredMb: 1060.2,
    approxDownloadMb: 420,
    contextWindow: 4096,
    license: 'Apache-2.0',
    licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    sourceUrl: 'https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
    supported: true,
    enabled: true,
    engineType: 'webllm',
    notes:
      'Broad-compatibility fp32-compute variant verified in WebLLM prebuiltAppConfig. Use this on GPUs without the WebGPU shader-f16 extension (such as NVIDIA Pascal / Quadro P-series).',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    name: 'Qwen 2.5 1.5B Instruct (q4f32)',
    family: 'Qwen',
    modality: 'text',
    parameterCount: '1.5B',
    quantization: 'q4f32_1',
    vramRequiredMb: 1888.97,
    approxDownloadMb: 1050,
    contextWindow: 4096,
    license: 'Apache-2.0',
    licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    sourceUrl: 'https://huggingface.co/mlc-ai/Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    supported: true,
    enabled: true,
    engineType: 'webllm',
    notes:
      'Higher-quality 1.5B fp32-compute variant verified in WebLLM prebuiltAppConfig. Ideal for 4 GB+ GPUs without shader-f16 support (such as NVIDIA Quadro P2200).',
  },
  {
    id: 'planned-gemma-2b-webgpu',
    name: 'Gemma Family (Planned Module)',
    family: 'Gemma',
    modality: 'text',
    parameterCount: '2B–9B',
    quantization: 'q4f16_1',
    vramRequiredMb: 2400,
    approxDownloadMb: 1500,
    contextWindow: 8192,
    license: 'Gemma Terms of Use',
    licenseUrl: 'https://ai.google.dev/gemma/terms',
    sourceUrl: 'https://huggingface.co/google',
    supported: false,
    enabled: false,
    engineType: 'planned',
    notes: 'Planned future WebLLM adapter slot. Not yet enabled for execution in this MVP.',
  },
  {
    id: 'planned-llama-3.2-webgpu',
    name: 'Llama 3.2 Family (Planned Module)',
    family: 'Llama',
    modality: 'text',
    parameterCount: '1B–3B',
    quantization: 'q4f16_1',
    vramRequiredMb: 2200,
    approxDownloadMb: 1400,
    contextWindow: 8192,
    license: 'Llama 3.2 Community License',
    licenseUrl: 'https://www.llama.com/llama3_2/license/',
    sourceUrl: 'https://huggingface.co/meta-llama',
    supported: false,
    enabled: false,
    engineType: 'planned',
    notes: 'Planned future WebLLM adapter slot. Not yet enabled for execution in this MVP.',
  },
  {
    id: 'planned-phi-3.5-webgpu',
    name: 'Phi-3.5 Mini (Planned Module)',
    family: 'Phi',
    modality: 'text',
    parameterCount: '3.8B',
    quantization: 'q4f16_1',
    vramRequiredMb: 3600,
    approxDownloadMb: 2300,
    contextWindow: 4096,
    license: 'MIT',
    licenseUrl: 'https://opensource.org/licenses/MIT',
    sourceUrl: 'https://huggingface.co/microsoft',
    supported: false,
    enabled: false,
    engineType: 'planned',
    notes: 'Planned future WebLLM adapter slot. Not yet enabled for execution in this MVP.',
  },
  {
    id: 'planned-whisper-webgpu',
    name: 'Whisper Speech-to-Text (Planned Module)',
    family: 'Whisper',
    modality: 'audio',
    parameterCount: 'Tiny–Small',
    quantization: 'fp16/q8',
    vramRequiredMb: 1024,
    approxDownloadMb: 450,
    contextWindow: 3000,
    license: 'MIT',
    licenseUrl: 'https://opensource.org/licenses/MIT',
    sourceUrl: 'https://huggingface.co/openai',
    supported: false,
    enabled: false,
    engineType: 'planned',
    notes: 'Planned future audio inference module via WebGPU ONNX/Transformers runtime. Not active.',
  },
  {
    id: 'planned-diffusion-webgpu',
    name: 'WebGPU Image Generation (Planned Module)',
    family: 'Diffusion',
    modality: 'image',
    parameterCount: 'SD-Turbo',
    quantization: 'fp16',
    vramRequiredMb: 4096,
    approxDownloadMb: 2800,
    contextWindow: 77,
    license: 'Open Weights (TBD)',
    licenseUrl: 'https://opensource.org/licenses',
    sourceUrl: 'https://huggingface.co',
    supported: false,
    enabled: false,
    engineType: 'planned',
    notes: 'Planned future image-generation inference adapter. Not active in this MVP.',
  },
];

export type WorkerStatus = 'idle' | 'busy' | 'paused' | 'offline' | 'disabled';

export interface WorkerGpuInfo {
  vendor: string;
  architecture: string;
  description: string;
  shaderF16: boolean;
  maxBufferMb: number;
  deviceMemoryGb: number | null;
}

export interface WorkerRecord {
  id: string;
  userId: string;
  username: string;
  modelId: string;
  status: WorkerStatus;
  gpuVendor: string;
  gpuArchitecture: string;
  gpuDescription: string;
  shaderF16: boolean;
  maxBufferMb: number;
  deviceMemoryGb: number | null;
  completedJobs: number;
  failedJobs: number;
  totalComputeMs: number;
  disabled: boolean;
  disabledReason: string | null;
  lastHeartbeatAt: string;
  createdAt: string;
}

export type JobStatus =
  | 'queued'
  | 'assigned'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ValidationStatus = 'pending' | 'basic_passed' | 'rejected';

export interface JobRecord {
  id: string;
  clientRequestId: string;
  requesterId: string;
  requesterUsername: string;
  workerId: string | null;
  workerUserId: string | null;
  workerUsername: string | null;
  modelId: string;
  prompt: string;
  systemPrompt: string | null;
  maxTokens: number;
  temperature: number;
  status: JobStatus;
  responseText: string | null;
  validationStatus: ValidationStatus;
  validationNotes: string | null;
  creditCost: number;
  workerReward: number;
  platformFee: number;
  retryCount: number;
  maxRetries: number;
  leaseExpiresAt: string | null;
  computeDurationMs: number | null;
  tokensGenerated: number | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type CreditTxType =
  | 'signup_bonus'
  | 'job_reserve'
  | 'worker_reward'
  | 'platform_fee'
  | 'job_refund'
  | 'admin_adjustment';

export interface CreditTransaction {
  id: string;
  userId: string | null;
  username: string | null;
  jobId: string | null;
  type: CreditTxType;
  amount: number;
  balanceAfter: number | null;
  description: string;
  createdAt: string;
}

export interface ErrorLogRecord {
  id: string;
  level: 'warn' | 'error';
  category: string;
  message: string;
  contextJson: string | null;
  userId: string | null;
  workerId: string | null;
  jobId: string | null;
  createdAt: string;
}

export interface ThroughputPoint {
  bucketLabel: string;
  completedJobs: number;
  failedJobs: number;
  avgComputeMs: number;
}

export interface NetworkMetrics {
  availableWorkers: number;
  busyWorkers: number;
  pausedWorkers: number;
  totalOnlineWorkers: number;
  queuedJobs: number;
  activeJobs: number;
  completedJobs: number;
  failedJobs: number;
  totalComputeMs: number;
  totalPlatformFees: number;
  totalCreditsIssued: number;
  totalWorkerRewardsPaid: number;
  registeredUsers: number;
  availableModelsCount: number;
  throughputSeries: ThroughputPoint[];
}

export interface UserDashboardSummary {
  user: UserPublic;
  completedRequestedJobs: number;
  completedWorkedJobs: number;
  contributedComputeMs: number;
  creditsEarned: number;
  creditsSpent: number;
  activeUserWorkers: number;
}
