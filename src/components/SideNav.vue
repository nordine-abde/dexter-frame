<script setup lang="ts">
import { CircleHelp, Clapperboard, Download, Folder, Settings, Sparkles } from '@lucide/vue';
</script>

<template>
  <nav class="side-nav" aria-label="Primary">
    <div class="brand-mark" aria-label="Dexter Frame">DF</div>

    <div class="nav-group">
      <button class="nav-button" type="button" title="Projects">
        <Folder :size="21" />
      </button>
      <button class="nav-button active" type="button" title="Editor">
        <Clapperboard :size="22" />
      </button>
      <button class="nav-button" type="button" title="AI Tools">
        <Sparkles :size="21" />
      </button>
      <button class="nav-button" type="button" title="Export">
        <Download :size="21" />
      </button>
    </div>

    <div class="nav-group nav-bottom">
      <button class="nav-button" type="button" title="Settings">
        <Settings :size="20" />
      </button>
      <button class="nav-button" type="button" title="Help">
        <CircleHelp :size="20" />
      </button>
    </div>
  </nav>
</template>
