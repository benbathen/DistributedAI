import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {CREDIT_ECONOMY, type CreditTxType} from '../../shared/models';
import {ApiClient} from '../services/api-client';

@Component({
  selector: 'app-credits-page',
  imports: [MatIconModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-8">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-100">
            Credits and Transactions
          </h1>
          <p class="mt-1 text-sm text-slate-400">
            Server-authoritative virtual credit ledger backed by atomic SQLite transactions.
          </p>
        </div>
        @if (api.isAuthenticated()) {
          <button
            type="button"
            (click)="refresh()"
            class="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#141922] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1a212e] transition-colors whitespace-nowrap shrink-0"
          >
            <mat-icon class="!text-[16px]">refresh</mat-icon>
            <span>Refresh Ledger</span>
          </button>
        }
      </div>

      <!-- Demonstration Test Credit Policy Notice -->
      <div
        class="rounded-xl border border-white/[0.08] bg-[#141922] px-5 py-4 flex items-start gap-3 text-xs text-slate-300"
      >
        <mat-icon class="!text-[18px] text-cyan-400 mt-0.5 shrink-0">info</mat-icon>
        <div class="leading-relaxed">
          <span class="font-medium text-slate-100">Demonstration Test Credits Only:</span>
          ComputeShare AI credits are nontransferable, non-cash accounting units in this initial
          version. New accounts receive {{ economy.SIGNUP_BONUS }} demo credits. Distributed
          requests reserve {{ economy.JOB_COST }} credits ({{ economy.WORKER_REWARD }} credited to
          the fulfilling worker, {{ economy.PLATFORM_FEE }} recorded as a platform fee). Local GPU
          processing costs 0 credits.
        </div>
      </div>

      @if (!api.isAuthenticated()) {
        <div
          class="rounded-xl border border-white/[0.08] bg-[#141922] p-8 text-center space-y-3"
        >
          <p class="text-sm font-medium text-slate-200">Sign in to view your credit ledger</p>
          <p class="text-xs text-slate-400">
            Every signup bonus, job reservation, worker reward, and automatic failure refund is
            recorded in your personal ledger.
          </p>
          <a
            routerLink="/auth"
            class="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
          >
            <mat-icon class="!text-[16px]">login</mat-icon>
            <span>Sign In or Register</span>
          </a>
        </div>
      } @else {
        <!-- Balance Summary -->
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
            <div class="text-xs text-slate-400">Available Balance</div>
            <div class="mt-2 text-2xl font-semibold font-mono tabular-nums text-cyan-300">
              {{ api.user()?.creditBalance ?? 0 }} cr
            </div>
          </div>
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
            <div class="text-xs text-slate-400">Earned From GPU Work</div>
            <div class="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-400">
              +{{ api.userSummary()?.creditsEarned ?? 0 }} cr
            </div>
          </div>
          <div class="rounded-xl border border-white/[0.08] bg-[#141922] p-5">
            <div class="text-xs text-slate-400">Net Spent on Requests</div>
            <div class="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-200">
              -{{ api.userSummary()?.creditsSpent ?? 0 }} cr
            </div>
          </div>
        </div>

        <!-- Filter & Ledger Table -->
        <div class="rounded-xl border border-white/[0.08] bg-[#141922] overflow-hidden">
          <div
            class="border-b border-white/[0.06] px-5 py-4 flex flex-wrap items-center justify-between gap-3"
          >
            <h2 class="text-base font-semibold text-slate-100">Transaction History</h2>
            <div class="flex flex-wrap items-center gap-1 rounded-lg bg-[#0e1116] p-1">
              @for (f of filterOptions; track f.value) {
                <button
                  type="button"
                  (click)="activeFilter.set(f.value)"
                  class="rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                  [class]="
                    activeFilter() === f.value
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                >
                  {{ f.label }}
                </button>
              }
            </div>
          </div>

          @if (filteredTransactions().length === 0) {
            <div class="px-5 py-10 text-center text-xs text-slate-500">
              No transactions match this filter yet.
            </div>
          } @else {
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-white/[0.06] bg-[#121720] text-slate-400">
                  <tr>
                    <th class="px-5 py-3 font-medium">Timestamp</th>
                    <th class="px-5 py-3 font-medium">Type</th>
                    <th class="px-5 py-3 font-medium">Description</th>
                    <th class="px-5 py-3 font-medium text-right">Amount</th>
                    <th class="px-5 py-3 font-medium text-right">Balance After</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/[0.05]">
                  @for (tx of filteredTransactions(); track tx.id) {
                    <tr class="hover:bg-white/[0.02]">
                      <td class="px-5 py-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {{ formatTime(tx.createdAt) }}
                      </td>
                      <td class="px-5 py-3 font-mono text-slate-300">{{ formatType(tx.type) }}</td>
                      <td class="px-5 py-3 text-slate-300">{{ tx.description }}</td>
                      <td
                        class="px-5 py-3 text-right font-mono tabular-nums font-medium"
                        [class]="tx.amount >= 0 ? 'text-emerald-400' : 'text-red-300'"
                      >
                        {{ tx.amount >= 0 ? '+' + tx.amount : tx.amount }} cr
                      </td>
                      <td class="px-5 py-3 text-right font-mono tabular-nums text-slate-200">
                        {{ tx.balanceAfter !== null ? tx.balanceAfter + ' cr' : '—' }}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class CreditsPage implements OnInit {
  protected readonly api = inject(ApiClient);
  protected readonly economy = CREDIT_ECONOMY;

  readonly activeFilter = signal<'all' | CreditTxType>('all');

  readonly filterOptions: {value: 'all' | CreditTxType; label: string}[] = [
    {value: 'all', label: 'All'},
    {value: 'worker_reward', label: 'Worker Rewards'},
    {value: 'job_reserve', label: 'Job Reserves'},
    {value: 'job_refund', label: 'Refunds'},
    {value: 'signup_bonus', label: 'Signup Bonus'},
  ];

  readonly filteredTransactions = computed(() => {
    const filter = this.activeFilter();
    const list = this.api.transactions();
    return filter === 'all' ? list : list.filter((tx) => tx.type === filter);
  });

  ngOnInit(): void {
    if (this.api.isAuthenticated()) {
      void this.refresh();
    }
  }

  async refresh(): Promise<void> {
    await this.api.refreshTransactions();
  }

  formatType(type: CreditTxType): string {
    return type.replace(/_/g, ' ');
  }

  formatTime(iso: string): string {
    return new Date(iso).toLocaleString();
  }
}
