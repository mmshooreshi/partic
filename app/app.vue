<script setup lang="ts"></script>

<template>
  <main style="min-height:100vh;display:grid;place-items:center;background:#0b1020">
    <ParticlesLogoControl
      src="/mmti1.png"
      :width="900"
      :height="400"
      :gap="3"
      :size="3"
      :mouseForce="22"
      :spring="0.06"
      :damping="0.88"
    />
  </main>
</template>
