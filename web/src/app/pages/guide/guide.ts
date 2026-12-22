import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { SCENES } from '../../core/models';
import { Wordmark } from '../../shared/wordmark';
import { GUIDE_CONTENT } from './guide-content';
import { GuideDraft } from './guide-draft';

@Component({
  selector: 'mm-guide',
  imports: [RouterLink, Wordmark, GuideDraft],
  templateUrl: './guide.html',
  styleUrl: './guide.css',
})
export class GuidePage {
  readonly scene = input<string>();
  protected readonly auth = inject(AuthService);
  protected readonly scenes = SCENES;
  protected readonly selectedScene = linkedSignal(() => SCENES.find(({ value }) => value === this.scene())?.value ?? 'tech');
  protected readonly content = computed(() => GUIDE_CONTENT[this.selectedScene()]);
}
