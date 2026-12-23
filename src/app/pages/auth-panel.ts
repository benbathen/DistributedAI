import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Router} from '@angular/router';
import {ApiClient} from '../services/api-client';

@Component({
  selector: 'app-auth-panel',
  imports: [ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mx-auto max-w-4xl py-6">
      <div class="grid grid-cols-1 gap-8 lg:grid-cols-12 items-stretch">
        <div
          class="lg:col-span-5 flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#141922] p-6"
        >
          <div class="space-y-4">
            <h1 class="text-2xl font-semibold tracking-tight text-slate-100">
              Join the ComputeShare AI network
            </h1>
            <p class="text-sm leading-relaxed text-slate-400">
              Contribute unused WebGPU compute directly from your browser or submit prompts to
              verified community workers running open-source Qwen models.
            </p>

            <div class="space-y-3 pt-2 border-t border-white/[0.06] text-sm">
              <div class="flex items-start gap-3">
                <mat-icon class="!text-[18px] text-cyan-400 mt-0.5 shrink-0">toll</mat-icon>
                <div>
                  <div class="font-medium text-slate-200">100 Demonstration Credits</div>
                  <p class="text-xs text-slate-400">
                    New accounts receive 100 nontransferable, non-cash test credits automatically.
                  </p>
                </div>
              </div>
              <div class="flex items-start gap-3">
                <mat-icon class="!text-[18px] text-blue-400 mt-0.5 shrink-0">memory</mat-icon>
                <div>
                  <div class="font-medium text-slate-200">Real Browser WebGPU Inference</div>
                  <p class="text-xs text-slate-400">
                    No paid cloud APIs or simulated workers. All inference runs in isolated WebLLM
                    Web Workers.
                  </p>
                </div>
              </div>
              <div class="flex items-start gap-3">
                <mat-icon class="!text-[18px] text-emerald-400 mt-0.5 shrink-0">shield</mat-icon>
                <div>
                  <div class="font-medium text-slate-200">Explicit Consent & Privacy</div>
                  <p class="text-xs text-slate-400">
                    GPU worker mode never starts automatically. Use Free Local Mode for private
                    prompts.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div class="pt-6 mt-6 border-t border-white/[0.06] text-xs text-slate-500">
            Session credentials stay in browser memory so two tabs can run independent User A and
            User B sessions side by side.
          </div>
        </div>

        <div class="lg:col-span-7 rounded-xl border border-white/[0.08] bg-[#141922] p-6">
          <div class="flex items-center gap-1 p-1 rounded-lg bg-[#0e1116] border border-white/[0.06] mb-6 w-fit">
            <button
              type="button"
              (click)="setMode('login')"
              class="px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
              [class]="
                mode() === 'login'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              "
            >
              Sign In
            </button>
            <button
              type="button"
              (click)="setMode('register')"
              class="px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
              [class]="
                mode() === 'register'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              "
            >
              Create Account
            </button>
          </div>

          @if (errorMessage()) {
            <div
              class="mb-5 flex items-start gap-2.5 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
              role="alert"
            >
              <mat-icon class="!text-[18px] text-red-400 mt-0.5 shrink-0">error_outline</mat-icon>
              <span>{{ errorMessage() }}</span>
            </div>
          }

          @if (mode() === 'login') {
            <form [formGroup]="loginForm" (ngSubmit)="submitLogin()" class="space-y-4">
              <div>
                <label
                  for="login-identifier"
                  class="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Email or Username
                </label>
                <input
                  id="login-identifier"
                  type="text"
                  formControlName="identifier"
                  autocomplete="username"
                  placeholder="alice@example.com or worker_alice"
                  class="w-full rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label for="login-password" class="block text-xs font-medium text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  formControlName="password"
                  autocomplete="current-password"
                  placeholder="Enter your password"
                  class="w-full rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                [disabled]="submitting() || loginForm.invalid"
                class="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <mat-icon class="!text-[18px]">login</mat-icon>
                <span>{{ submitting() ? 'Signing in...' : 'Sign In' }}</span>
              </button>
            </form>
          } @else {
            <form [formGroup]="registerForm" (ngSubmit)="submitRegister()" class="space-y-4">
              <div>
                <label for="reg-username" class="block text-xs font-medium text-slate-300 mb-1.5">
                  Username
                </label>
                <input
                  id="reg-username"
                  type="text"
                  formControlName="username"
                  autocomplete="username"
                  placeholder="e.g. gpu_contributor"
                  class="w-full rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <p class="mt-1 text-xs text-slate-500">
                  3–32 characters: letters, numbers, underscores, or hyphens.
                </p>
              </div>

              <div>
                <label for="reg-email" class="block text-xs font-medium text-slate-300 mb-1.5">
                  Email Address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  formControlName="email"
                  autocomplete="email"
                  placeholder="you@example.com"
                  class="w-full rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label for="reg-password" class="block text-xs font-medium text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  id="reg-password"
                  type="password"
                  formControlName="password"
                  autocomplete="new-password"
                  placeholder="Minimum 8 characters"
                  class="w-full rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                [disabled]="submitting() || registerForm.invalid"
                class="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <mat-icon class="!text-[18px]">person_add</mat-icon>
                <span>
                  {{ submitting() ? 'Creating account...' : 'Create Account & Claim 100 Test Credits' }}
                </span>
              </button>
            </form>
          }
        </div>
      </div>
    </div>
  `,
})
export class AuthPanel {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);

  readonly mode = signal<'login' | 'register'>('register');
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);

  readonly loginForm = new FormGroup({
    identifier: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    password: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
  });

  readonly registerForm = new FormGroup({
    username: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(3), Validators.maxLength(32)],
    }),
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(8)],
    }),
  });

  setMode(mode: 'login' | 'register'): void {
    this.mode.set(mode);
    this.errorMessage.set(null);
  }

  async submitLogin(): Promise<void> {
    if (this.loginForm.invalid) {
      return;
    }
    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      const {identifier, password} = this.loginForm.getRawValue();
      await this.api.login(identifier, password);
      await this.router.navigateByUrl('/overview');
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      this.submitting.set(false);
    }
  }

  async submitRegister(): Promise<void> {
    if (this.registerForm.invalid) {
      return;
    }
    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      const {username, email, password} = this.registerForm.getRawValue();
      await this.api.register(username, email, password);
      await this.router.navigateByUrl('/overview');
    } catch (err) {
      this.errorMessage.set(err instanceof Error ? err.message : 'Account registration failed.');
    } finally {
      this.submitting.set(false);
    }
  }
}
