import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {ApiClient} from '../services/api-client';
import {WebLlmInference} from '../services/inference-engine';
import {WorkerCoordinator} from '../services/worker-coordinator';

@Component({
  selector: 'app-settings-page',
  imports: [ReactiveFormsModule, MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-8 max-w-4xl">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-slate-100">Settings</h1>
        <p class="mt-1 text-sm text-slate-400">
          Manage browser consent, local WebLLM cache, security disclosures, and administrator
          access.
        </p>
      </div>

      <!-- Account Profile -->
      <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 space-y-4">
        <h2 class="text-base font-semibold text-slate-100">Account & Session</h2>
        @if (api.user(); as u) {
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <div class="rounded-lg bg-[#0e1116] p-3.5 border border-white/[0.06]">
              <div class="text-slate-500">Username</div>
              <div class="mt-1 font-medium text-slate-100">{{ u.username }}</div>
            </div>
            <div class="rounded-lg bg-[#0e1116] p-3.5 border border-white/[0.06]">
              <div class="text-slate-500">Email</div>
              <div class="mt-1 font-medium text-slate-100">{{ u.email }}</div>
            </div>
            <div class="rounded-lg bg-[#0e1116] p-3.5 border border-white/[0.06]">
              <div class="text-slate-500">Role</div>
              <div class="mt-1 font-mono text-cyan-300 capitalize">{{ u.role }}</div>
            </div>
          </div>
          <div class="pt-2">
            <button
              type="button"
              (click)="signOut()"
              class="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-200 hover:bg-red-500/20 transition-colors"
            >
              <mat-icon class="!text-[16px]">logout</mat-icon>
              <span>Sign Out & Stop Worker</span>
            </button>
          </div>
        } @else {
          <p class="text-xs text-slate-400">Not currently signed in.</p>
          <a
            routerLink="/auth"
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
          >
            <mat-icon class="!text-[16px]">login</mat-icon>
            <span>Sign In or Register</span>
          </a>
        }
      </div>

      <!-- Privacy, Validation & Security Disclosures -->
      <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 space-y-3">
        <h2 class="text-base font-semibold text-slate-100">
          Security, Validation & Privacy Architecture
        </h2>
        <div class="space-y-3 text-xs leading-relaxed text-slate-400">
          <p>
            <span class="font-medium text-slate-200">Basic Result Validation vs. Cryptographic Proof:</span>
            Completed distributed jobs undergo server-side basic validation (schema checks, active
            worker lease verification, non-empty text, token/length ceilings, and anti-self-dealing
            enforcement). This MVP does not claim zero-knowledge or cryptographic proof of
            inference, nor fraud-proof execution.
          </p>
          <p>
            <span class="font-medium text-slate-200">Approved Inference Modules Only:</span>
            Browser workers exclusively execute verified pretrained WebLLM models inside isolated
            Web Workers. Arbitrary customer-supplied code is never downloaded or executed.
          </p>
          <p>
            <span class="font-medium text-slate-200">Prompt Privacy Boundary:</span>
            Distributed inference is intended strictly for non-confidential text because remote
            community GPU workers receive the prompt to run generation. Use Free Local Mode in AI
            Chat for confidential text.
          </p>
        </div>
      </div>

      <!-- Browser Consent & GPU Cache Controls -->
      <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 space-y-4">
        <h2 class="text-base font-semibold text-slate-100">Local GPU & Consent Controls</h2>
        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            (click)="coordinator.revokeAllConsent()"
            class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0e1116] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors"
          >
            <mat-icon class="!text-[16px]">gpp_bad</mat-icon>
            <span>Revoke Worker & Download Consent</span>
          </button>
          <button
            type="button"
            (click)="inference.unload()"
            [disabled]="!inference.loadedModelId()"
            class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0e1116] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] disabled:opacity-45 transition-colors"
          >
            <mat-icon class="!text-[16px]">eject</mat-icon>
            <span>Unload Active WebGPU Model</span>
          </button>
        </div>
      </div>

      <!-- Administrator Access Setup / Claim -->
      @if (api.isAuthenticated()) {
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-6 space-y-4">
          <h2 class="text-base font-semibold text-slate-100">Administrator Access</h2>

          @if (api.isAdmin()) {
            <div class="flex flex-wrap items-center justify-between gap-4">
              <p class="text-xs text-emerald-300">
                Your account has administrator privileges. You can monitor network health and
                disable problematic workers or models.
              </p>
              <a
                routerLink="/admin"
                class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
              >
                <mat-icon class="!text-[16px]">admin_panel_settings</mat-icon>
                <span>Open Admin Panel</span>
              </a>
            </div>
          } @else {
            @if (adminMessage()) {
              <div class="text-xs text-emerald-300">{{ adminMessage() }}</div>
            }
            @if (adminError()) {
              <div class="text-xs text-red-400">{{ adminError() }}</div>
            }

            @if (!api.bootstrapStatus().hasAdmin && !api.bootstrapStatus().requiresEnvPasscode) {
              <p class="text-xs text-slate-400 leading-relaxed">
                No administrator has been configured on this server yet. You may claim initial
                administrator access once for this account. After claiming, this first-run route
                locks automatically.
              </p>
              <button
                type="button"
                (click)="claimAdmin()"
                [disabled]="claiming()"
                class="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 transition-colors"
              >
                <mat-icon class="!text-[16px]">admin_panel_settings</mat-icon>
                <span>
                  {{ claiming() ? 'Claiming...' : 'Claim Initial Administrator Access' }}
                </span>
              </button>
            } @else {
              <p class="text-xs text-slate-400 leading-relaxed">
                Enter the server-configured <code class="text-slate-200">ADMIN_PASSCODE</code> to
                elevate this account to administrator.
              </p>
              <form
                [formGroup]="adminForm"
                (ngSubmit)="claimAdmin()"
                class="flex flex-wrap items-center gap-3"
              >
                <input
                  type="password"
                  formControlName="passcode"
                  placeholder="Server ADMIN_PASSCODE"
                  class="rounded-lg border border-white/[0.1] bg-[#0e1116] px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  [disabled]="claiming()"
                  class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
                >
                  <mat-icon class="!text-[16px]">verified_user</mat-icon>
                  <span>Verify Passcode</span>
                </button>
              </form>
            }
          }
        </div>
      }
    </div>
  `,
})
export class SettingsPage implements OnInit {
  protected readonly api = inject(ApiClient);
  protected readonly inference = inject(WebLlmInference);
  protected readonly coordinator = inject(WorkerCoordinator);

  readonly claiming = signal(false);
  readonly adminError = signal<string | null>(null);
  readonly adminMessage = signal<string | null>(null);

  readonly adminForm = new FormGroup({
    passcode: new FormControl('', {nonNullable: true}),
  });

  ngOnInit(): void {
    void this.api.loadBootstrapStatus();
  }

  async signOut(): Promise<void> {
    await this.coordinator.stopWorker();
    this.api.clearSession();
  }

  async claimAdmin(): Promise<void> {
    this.claiming.set(true);
    this.adminError.set(null);
    this.adminMessage.set(null);
    try {
      const passcode = this.adminForm.controls.passcode.value.trim() || undefined;
      await this.api.claimAdmin(passcode);
      this.adminMessage.set('Administrator privileges granted.');
    } catch (err) {
      this.adminError.set(err instanceof Error ? err.message : 'Unable to claim admin access.');
    } finally {
      this.claiming.set(false);
    }
  }
}
