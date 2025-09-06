<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { NextParticle } from '@/lib/next-particle'

const img = ref<HTMLImageElement|null>(null)
let np: NextParticle | null = null

onMounted(() => {
  // Hide the <img> and let NextParticle create & insert a <canvas> next to it
  if (!img.value) return
  img.value.style.display = 'none'

  np = new NextParticle({
    image: img.value!,
    wrapperElement: img.value!.parentElement as HTMLElement,
    width: 350,
    height: 150,
    maxWidth: 350,
    gravity: 0.11,
    mouseForce: 20,
    noise: 3,
    particleGap: 1,
    renderer: 'webgl' // will fall back to 2D if WebGL2 is not available
  })
})

onBeforeUnmount(() => {
  np?.stop()
  np = null
})
</script>

<template>
  <!-- The image is only used to sample pixels. Keep it same-origin in /public -->
  <img ref="img" src="/mmti1.png" width="350" height="150" alt="Nuxt × Vercel" />
</template>

<style scoped>
img { display: none; }
</style>
