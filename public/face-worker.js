// A classic worker keeps the WASM loader and synchronous inference off the render thread.
let tracker
self.onmessage = async ({data}) => {
  try {
    if (data.init) {
      const { FaceLandmarker, FilesetResolver } = await import('/vision/vision_bundle.mjs')
      tracker = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/vision'), {
        baseOptions: { modelAssetPath: '/face_landmarker.task' },
        runningMode: 'VIDEO', numFaces: 1
      })
      self.postMessage({ready:true})
      return
    }
    const {faceLandmarks} = tracker.detectForVideo(data.frame, data.time)
    const face = faceLandmarks[0]
    // Three bilateral pairs around the sides of the skull. Gaze, eyelids,
    // nose and mouth do not participate in the position estimate.
    self.postMessage({time:data.time, points: face ? [127,356,234,454,93,323].map(i=>face[i]) : null})
  } catch (error) {
    self.postMessage({error:String(error)})
  } finally {
    data.frame?.close()
  }
}
