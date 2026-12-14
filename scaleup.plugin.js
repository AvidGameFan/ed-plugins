/**
 * Scale Up
 * v.3.5.1, last updated: 12/13/2026
 * By Gary W.
 * 
 * Scaling up, maintaining close ratio, with img2img to increase resolution of output.
 * 
 * Updated to support newer "diffusors" version of Easy Diffusion and SDXL, which can make use
 * of much higher resolutions than before.  (Note that new Nvidia drivers [since version 532]
 * and installing xformers will allow even further higher resolution limits.)
 *  
 * The expected workflow is to use ScaleUp to gradually increase resolution, while allowing 
 * Stable Diffusion to add detail.  At some point, when you're satisfied with the results,
 * you may want to use the Scale Up MAX button to jump to the highest resolution supported 
 * by your video card. 
 * 
 * Additionally, there is a "split" icon at the end -- this will divide the image into quarters,
 * and upscale each one.  You'll need to use an external program to merge the pieces.
 *
 * Another big change is that ScaleUp will grab the prompt AND the model name from the input
 * area, not from the source image. This allows you to easily swap from "base" to "refiner".
 * 
 * Now uses the original sampler from the original image, not "ddim".  Uses the model specified
 * in the UI, not in the original image, so that you may change models as you scale-up.
 * Added support for controlnet, to allow more detail without as much severe modifications
 * to the original image.
 * 
 * 
 * Free to use with the CMDR2 Stable Diffusion UI.
 * 
 */

//needs to be outside of the wrapper, as the input items are in the main UI.
//These initial values can be overwritten upon startup -- do not rely on these as defaults.
var ScaleUpSettings = {
  pixelChunks: "normal",  // "normal", "16", or "64"
  useChangedPrompt: false,
  useChangedModel: false,
  resizeImage: true,
  reuseControlnet: false,
  controlnetType: "tile",  // "tile", "lineart_realistic", or "lineart_anime"
  useInputSteps: false
  //useControlNet: false,
};


/**********************************************************************
EDIT THE BELOW to put in the maximum resolutions your video card can handle. 
These values work (usually) for the Nvidia 2060 Super with 8GB VRAM. 
If you go too large, you'll see "Error: CUDA out of memory". 

The ideal maximum amount may vary depending upon not just the amount of
installed VRAM, but if using Nvidia driver v532 or greater, half of your
system RAM is also available for use (if slower).  Edit these values
to find the right balance; you may want a higher size if your memory
allows, or you may want to keep values lower, for faster run-times.
Installing xformers will also greatly reduce the RAM impact, and allow
for much greater sizes.
***********************************************************************/

(function() { "use strict"


//Original 1.5 limits: 1280 * 1536 ( 1536	* 896 balanced?)
//For 8GB VRAM and xformers, try 2592 * 2016 or more.
//Between more recent versions of ED and improved Nvidia drivers, you can now generate much larger (in late 2023) than before (early 2023).
var maxTotalResolution = 10000000; //6000000; //2048 * 1088; //put max 'low' mode resolution here, max possible size when low mode is on
var maxTurboResolution = 1088	* 1664; //put max 'balanced' resolution here - larger output will enter 'low' mode, automatically.
var MaxSquareResolution =  3072; //was 2048;

//SDXL limits:2048*2048 or better
var maxTotalResolutionFlux = 3072*2304;  //GGUF Flux models can probably go further, but this is about the limit for GGUF Chroma on a 16GB video card.
var maxTotalResolutionXL = 4096*3072; //10000000; //3072	* 2304;  //maximum resolution to use in 'low' mode for SDXL.  Even for 8GB video cards, this number may be able to be raised.
var maxLatentUpscaler = 1728*1152; //1600*1152; //Max resolution in which to do the 2x.  Much larger, and Latent Upscaler will run out of memory.
var maxNoVaeTiling = 2200000; //5500000;  //max resolution to allow no VAE tiling.  Turn on VAE tiling for larger images, otherwise it loads more slowly.

// VRAM detection: updated by the system_info_update event dispatched by the main app.
// null = not yet detected; will fall back to the safe default of 768 in getSplitFilterMinSize().
var detectedVRAM = null;  // GB
document.addEventListener("system_info_update", function(e) {
    const devices = e.detail;
    if (!devices) return;
    // Prefer the active GPU; fall back to scanning devices.all.
    const sources = [
        ...Object.values(devices.active  || {}),
        ...Object.values(devices.all     || {}),
    ];
    for (const info of sources) {
        if (info && "mem_total" in info && info.mem_total > 0) {
            detectedVRAM = info.mem_total*0.9313225746;  // GB (float) - convert from bytes
            break;
        }
    }
});

// Returns the minimum short-side pixel size that triggers split-filter processing.
// <=6 GB  : None (always split)
// <8 GB  : 512
// >=8 GB : 768
// VRAM unknown: 768  (default / safe)
function getSplitFilterMinSize() {
    if (detectedVRAM === null) return 768;  // unknown – use safe default
    if (detectedVRAM <= 6)    return null;  // 6 GB or less – no minimum (always split)
    if (detectedVRAM < 8)     return 512;
    return 768;
}
//Note that the table entries go in pairs, if not 1:1 square ratio.
//Ratios that don't match exactly may slightly stretch or squish the image, but should be slight enough to not be noticeable.
//First two entries are the x,y resolutions of the image, and last entry is the upscale resolution for x.
//Regarding the non-exact sizes in the table: the earlier versions of Easy Diffusion required that the pixel length and width fall on 64-pixel boundaries.  This
//limitation is reduced to 8-pixel boundaries, except for certain cases.  Latant Upscaler and other features may still require 64-pixel boundaries.
var resTable = [
    [512,512,768],
    [768,768,960], //limited to 960, just because 1024x1024 is not usable on some people's configurations
    [640,512,960],  //exactly 1.25
    [512,640,768],  //exactly 1.25
    [960,768,1280],  //exactly 1.25
    [768,960,1024],  //exactly 1.25
    [768,512,960],  //exactly 1.5
    [512,768,640],  //exactly 1.5
    [960,768,1280],  //exactly 1.25
    [768,960,1024],  //exactly 1.25
    [768,576,1024],  //exactly 1.333
    [576,768,768],  //exactly 1.333
    [1024,768,1280],  //exactly 1.333
    [768,1024,960],  //exactly 1.333
    [832,576,1024],  //1.4444 -> 1.4545
    [576,832,704],  //1.4444 -> 1.4545
    [704,512,960],  //1.375 ->1.36
    [512,704,704],  //1.375 ->1.36
    [704,576,1024],  //1.222 -> 1.230
    [576,704,832],  //1.222 -> 1.230
    [960,640,1280],  //1.5 -> 1.54 (this ratio is further off than the others)
    [640,960,832],  //1.5 -> 1.54
    [896,576,1280],  //1.56 -> 1.54
    [576,896,832],  //1.56 -> 1.54
    [640,448,1280],  //1.428 -> 1.428
    [448,640,896],  //1.428 -> 1.428
    [1024,640,1536],  //1.6
    [640,1024,960],  //1.6
    [960,576,1280],  //1.667
    [576,960,768],  //1.667
    [832,512,1024],  //1.625 -> 1.6
    [512,832,640],  //1.625 -> 1.6
    [896,512,1024],  //1.75 -> 1.78
    [512,896,576],  //1.75 -> 1.78
    [576,1024,768],  //1.78 -> 1.75 (non-ED-standard resolution choice)
    [1024,576,1344],  //1.78 -> 1.75 
    [768,1344,832],  //1.75 -> 1.77 (non-ED-standard resolution choice)
    [1344,768,1472],  //1.75 -> 1.77 
    [960,512,1536],  //1.875 -> 1.846
    [512,960,832],  //1.875 -> 1.846
    [576,512,1024],  //1.125 -> 1.143
    [512,576,896],  //1.125 -> 1.143
    [1024,832,1280],  //1.230 -> 1.25
    [832,1024,1024],  //1.230 -> 1.25
    [768,640,1024],  //1.20 -> 1.23
    [640,768,832],  //1.20 -> 1.23
    [832,704,1024],  //1.18 -> 1.14 (larger ratio change)
    [704,832,896],  //1.18 -> 1.14
    [896,768,1024], //1.17 -> 1.14
    [768,896,896],  //1.17 -> 1.14
    [960,832,1024], //1.15 -> 1.14
    [832,960,896],  //1.15 -> 1.14
    [960,704,1280],  //1.36 ->1.33
    [704,960,960],  //1.36 ->1.33
    [1024,704,1280],  //1.45 ->1.43
    [704,1024,896],  //1.45 ->1.43
    //Using these almost-square sizes pushes the ratio closer to 1:1 as you scale up
    [640,576,832],  //1.111 -> 1.083
    [576,640,768],  //1.111 -> 1.083
    [704,640,896],  //1.10 -> 1.077
    [640,704,832],  //1.10 -> 1.077
    [768,704,896],  //1.09 -> 1.077
    [704,768,832],  //1.09 -> 1.077
    [832,768,1024],  //1.083 -> 1.067
    [768,832,960],  //1.083 -> 1.067
    [896,832,1024],  //1.077 -> 1.067
    [832,896,960],  //1.077 -> 1.067
    [960,896,1024],  //1.071 -> 1.067
    [896,960,960],  //1.071 -> 1.067
]
//For precicely maintaining the aspect ratio, and allowing for 8-pixel boundaries, use this table.  Selected resolutions may not match the UI entries.
//At larger image resolutions, the rounding to 8-pixels will be less apparent, where the formula will take over.
var exactResTable = [
  [512,512,768],
  [768,768,960], 
  [640,512,960],  //exactly 1.25
  [512,640,768],  //exactly 1.25
  [960,768,1280],  //exactly 1.25
  [768,960,1024],  //exactly 1.25
  [768,512,960],  //exactly 1.5
  [512,768,640],  //exactly 1.5
  [960,768,1280],  //exactly 1.25
  [768,960,1024],  //exactly 1.25
  [768,576,1024],  //exactly 1.333
  [576,768,768],  //exactly 1.333
  [1024,768,1280],  //exactly 1.333
  [768,1024,960],  //exactly 1.333
  [1280,960,1536],  //exactly 1.333 (nonstandard, but hits 64-pixel boundary)
  [960,1280,1152],  //exactly 1.333

  [832,576,1120],  //1.4444 -> 1.443 (nonstandard, not 64)
  [576,832,776],  //1.4444 -> 1.443
  [704,512,1056],  //1.375 exact (nonstandard, not 64)
  [512,704,768],  //1.375
  [704,576,968],  //1.222 exact (nonstandard, not 64)
  [576,704,792],  //1.222 
  [968,792,1232],  //1.222 exact (nonstandard, not 64)
  [792,968,1008],  //1.222 
  [960,640,1296],  //1.5  exact (nonstandard, not 64)
  [640,960,864],  //1.5
  [1296,864,1632],  //1.5  exact (nonstandard, not 64)
  [864,1296,1088],  //1.5 
  [2248,1496,2736],  //1.5  exact (standard monitor)
  [1496,2248,1824],  //1.5 
  [896,576,1280],  //1.556 -> 1.553
  [576,896,824],  //1.556 -> 1.553
  [640,448,1280],  //1.428 -> 1.428
  [448,640,896],  //1.428 -> 1.428
  [1024,640,1536],  //1.6
  [640,1024,960],  //1.6
  [960,576,1280],  //1.667
  [576,960,768],  //1.667
  [832,512,1040],  //1.625   exact (nonstandard, not 64)
  [512,832,640],  //1.625 
  [896,512,1120],  //1.75   exact (nonstandard, not 64)
  [512,896,640],  //1.75 
  [1120,640,1344],  //1.75   exact (nonstandard, not 64)
  [640,1120,768],  //1.75  (could also do 1288x736, but this one matches a SDXL starting res)
  [768,432,1024],  // 1.77  Standard monitor resolution
  [432,768,576],  // 1.77  Standard monitor resolution
  [1920,1080,2560],  // 1.77  Standard monitor resolution
  [1080,1920,1440],  // 1.77 
  [1024,576,1280],  //1.78   exact (nonstandard, not 64)
  [576,1024,720],  //1.78 
  [1280,720,1536],  //1.78   exact (nonstandard, not 64)
  [720,1280,864],  //1.78 
  [1408,792,1920],  //1.78   exact (nonstandard, not 64)
  [792,1408,1080],  //1.78 
  [1344,768,1456],  //1.75    exact (nonstandard, not 64)
  [768,1344,832],  //1.75 (non-ED-standard resolution choice)
  [960,512,1320],  //1.875   exact (nonstandard, not 64)
  [512,960,704],  //1.875
  [576,512,792],  //1.125   exact (nonstandard, not 64)
  [512,576,704],  //1.125
  [792,704,1008],  //1.125   exact (nonstandard, not 64)
  [704,792,896],  //1.125

// Recommended starting resolutions for SDXL.  Note that they don't actually match the given ratios.
// Fullscreen: 4:3 - 1152x896
// Widescreen: 16:9 - 1344x768
//    Use 1280x720 or 1408x792 instead.
// Ultrawide: 21:9 - 1536x640
// Mobile landscape: 3:2 - 1216x832
// Square: 1:1 - 1024x1024
// Mobile Portrait: 2:3 - 832x1216
// Tall: 9:16 - 768x1344

  [1152,896,1224],  //1.285714286 -> 1.285714286  exact (nonstandard, not 64)
  [896,1152,952],  //
  [1344,768,1400],  //1.75 exact (nonstandard, not 64)
  [768,1344,800],  //
  [1216,832,1344],  //1.461538462 ->1.460869565 (nonstandard, not 64)
  [832,1216,920],  //

  //default resolutions in ED, as of Feb. 2024:   768,832,896,960,1024,1088,1280,1496,1536

  [1280,768,1360],  //1.666666667 exact  (nonstandard, not 64)
  [768,1280,816],  //
  [1120,960,1400],  //1.166666667  exact  (nonstandard, not 64)
  [960,1120,1200],  //
  [1088,960,1224],  //1.133333333  exact  (nonstandard, not 64)
  [960,1088,1080],  //
  
//These resolutions are exact from the formula, and don't need to be in the table. (And others, but these are likely to be common.)
//1280x1024 -> 1600x1280
//1088x896 -> 1360x1120
//1280x768 ->	1600 x 960
//1280x832 ->	1600x1040
//1280x896 ->	1600x1120
//1280x960 ->	1600x1200
//1088x832 ->	1360 x 1040
//1152x768 -> 1440 x 960  - 1.5
]


var scalingIncrease1=1.25; //arbitrary amount to increase scaling, when beyond lookup table
var scalingIncrease2=1.5; //arbitrary amount to increase scaling, when beyond lookup table
var scalingIncreaseRegion=1.75; //arbitrary amount to increase scaling for region-based scaling
var contrastAmount=0.8;  //0.8 appears to slightly increase contrast; 0.7 is more neutral

//------------ controlnet model preferences ------------
//ControlNet model preferences - ordered by preference (first available will be used)
//These are checked against modelsDB["controlnet"] before use
var controlnetModelPreferences = {
  flux_canny: [
    "flux-canny-controlnet-v3.safetensors",
    "flux-canny-controlnet.safetensors", //generic placeholder name
    "TTPLANET_Controlnet_Tile_realistic_v2_fp16",  //tile model can work with lineart as well
    "FLUX.1-dev-ControlNet-Union-Pro-2.0.safetensors",
    "FLUX.1-dev-ControlNet-Union-Pro-2.0-fp8.safetensors"
 ],
  flux_tile: [
    "TTPLANET_Controlnet_Tile_realistic_v2_fp16",
    "flux-tile-controlnet.safetensors"  //generic placeholder name
  ],
  xl_canny: [
    "diffusers_xl_canny_full",
    "controlnet-union-sdxl-1.0l_promax.safetensors",
    "controlnet-union-promax-sdxl-1.0.safetensors",
    "controlnet-union-sdxl-promax-1.0.safetensors",
    "controlnet-union-sdxl-1.0.safetensors",
    "TTPLANET_Controlnet_Tile_realistic_v2_fp16",
    "controlnet_xl_canny.safetensors" //generic placeholder name
  ],
  xl_tile: [
    "TTPLANET_Controlnet_Tile_realistic_v2_fp16",
    "controlnet_xl_tile.safetensors" //generic placeholder name
  ],
  sd15_canny: [
    "control_v11p_sd15_canny"
  ],
  sd15_tile: [
    "control_v11f1e_sd15_tile"
  ]
};

//Helper function to find the first available controlnet model from preference list
//Returns the first model that exists in modelsDB, or the first in the list if modelsDB doesn't exist
function findAvailableControlnetModel(preferenceKey) {
  var preferences = controlnetModelPreferences[preferenceKey];
  if (!preferences || preferences.length === 0) {
    return null;
  }
  
  // If modelsDB doesn't exist, fall back to first preference
  if (!modelsDB || !modelsDB["controlnet"]) {
    return preferences[0];
  }
  
  var controlnetModels = modelsDB["controlnet"];
  
  // Check each preference in order
  for (var i = 0; i < preferences.length; i++) {
    var modelName = preferences[i];
    
    // Check for exact match first (model name as key)
    if (controlnetModels[modelName]) {
      return modelName;
    }
    
    // Check for partial match - if any key contains the model name or vice versa
    // This handles cases where model names might be paths or have different formats
    for (var key in controlnetModels) {
      if (controlnetModels.hasOwnProperty(key)) {
        // Extract just the filename from the key (in case it's a path)
        var keyBasename = key.split('/').pop().split('\\').pop();
        var modelBasename = modelName.split('/').pop().split('\\').pop();
        
        // Check exact match on basename
        if (keyBasename === modelBasename) {
          return key;
        }
        
        // Check if basenames contain each other (case-insensitive)
        if (keyBasename.toLowerCase().includes(modelBasename.toLowerCase()) ||
            modelBasename.toLowerCase().includes(keyBasename.toLowerCase())) {
          return key;
        }
      }
    }
  }
  
  // If no match found, fall back to first preference
  return preferences[0];
}
//------------------------------------------------


function maxRatio(maxRes, height, width) {
  return Math.sqrt(maxRes/(height*width));
}


function scaleUp(height,width,scalingIncrease) {
  var result=height;
  let table = (ScaleUpSettings.pixelChunks === "normal")?exactResTable:resTable;
  table.forEach(function(item){
      if (item[0]==height && 
          item[1]==width)
          {
          result=item[2]
          return;
          }
  })
  if (result==height || scalingIncrease!=scalingIncrease1) { /*no match found in table OR if not the first button, ignore table */
      if (height==width && scalingIncrease==scalingIncrease1) { /* and if square .. and using the first button, use 896.  Probably don't need to do it this way anymore. */
          if (height>=768 && height<MaxSquareResolution) {
              //result=MaxSquareResolution; //arbitrary
              result = ScaleUpMax(height,Math.min(maxRatio(maxTotalResolution, height, width),scalingIncrease));
          }
          else if (height<768) {
              result=896; //arbitrary
          }
      }
      else {  //we don't have any match, but let's just make up something, until we run out of resolution
          result = ScaleUpMax(height,Math.min(maxRatio(maxTotalResolution, height, width),scalingIncrease)); //arbitrarily go 1.25 times larger, until we hit max res
      }
  }
  return result;
}

//Model needs to have "turbo" in the filename to be recognized as a turbo model.
function isModelTurbo(modelName, loraList) {
  // Combined regex for all turbo-related terms
  if (/turbo|lightning|hyper|schnell|klein|flash|distill/i.test(modelName)) {
    return true;
  }
  
  //if any of the Loras contains "lcm", assume turbo lora -- fewer steps needed
  if (loraList != undefined) {
    if (Array.isArray(loraList) && loraList.length > 0) {
      // Check if any element in the array contains turbo-related terms
      return loraList.some(element => /lcm|hyper/i.test(element));
    } else if (typeof loraList === 'string') {
      // Single string check
      return /lcm|hyper/i.test(loraList);
    }
    // else, error!
  }
  return false;
}


function isSdxlModel() {
  if (!modelsDB) {
    return false;  //if the new functionality is not present, default to false, as we don't know if sdxl
  }
  let sdModel = stableDiffusionModelField.value
  let tags = modelsDB["stable-diffusion"][sdModel]?.tags || []  // newer ED function added around 10/2025
  let isSdxl = tags.some(tag => tag.startsWith("sd_xl"))
  return isSdxl
}

//Model needs to have "xl" in the filename to be recognized as an xl model.
//add any special cases as needed.
function isModelXl(modelName) {
  if (modelName == stableDiffusionModelField.value  // These model-check functions are only accurate if using the same model that's in the input field
    && isSdxlModel()) {
    return true;
  }
  //if we're unsure from the internal check, use the filename as a fall-back.
  
  // Combined regex for all XL-related terms
  return /xl|playground|disneyrealcartoonmix|mobius|zovya|anima(?=[^a-zA-Z]|$)/i.test(modelName) || isModelFlux(modelName); //Zovya models appear to mostly be Pony XL -- need to update if there are SD 1.5 models instead
}

//If flux, can use fewer steps
function isModelFlux(modelName) {
  if (modelName == stableDiffusionModelField.value  // These model-check functions are only accurate if using the same model that's in the input field
    && ((typeof isFluxModel === 'function' && isFluxModel())
    || (typeof isChromaModel === 'function' && isChromaModel()))) {  // newer ED functions added around 10/2025
    return true;
  }
  //if we're unsure from the internal check, use the filename as a fall-back.
  
  // Combined regex for all Flux-related terms
  return /flux|lyhAnime_kor|chroma|sd3|z-image|z_image|qwen|krea|klein|kroma/i.test(modelName);
}


function desiredModelName(origRequest, forceOrigModelName /*optional*/) {
  //Grab the model name from the user-input area instead of the original image.
  if (ScaleUpSettings.useChangedModel && !forceOrigModelName) {
    return $("#editor-settings #stable_diffusion_model")[0].dataset.path; 
  }
  else {
    return origRequest.use_stable_diffusion_model; //for the original model
  }
}
function desiredVaeName(origRequest) {
  //Grab the  name from the user-input area instead of the original image.
  if (ScaleUpSettings.useChangedModel) {
    return $("#editor-settings #vae_model")[0].dataset.path; 
  }
  else {
    return origRequest.use_vae_model; //for the original model
  }
}
function desiredTextEncoderName(origRequest) {
  if (ScaleUpSettings.useChangedModel) {
    // Get the JSON string from the UI
    let data = $("#editor-settings #text_encoder_model")[0].dataset.path;
    try {
      let parsed = JSON.parse(data);
      // Return the modelNames array, or an empty array if not found
      return parsed.modelNames || [];
    } catch (e) {
      // If parsing fails, return an empty array
      return [];
    }
  } else {
    // Use the original request's value
    return origRequest.use_text_encoder_model;
  }
}

//Use the new image, if available. If unavailable (in the filters), just use the origRequest.  Unfortunately, these do not match after using Upscaler.
//The filters don't have the image set.  Probably can revert them back to using origRequest directly.
//The main buttons have access to the image, which may vary from origRequest if an uscaler has been used.  The image values are more accurate,
//so using origRequest values will generate an incorrect label.  This seemingly can't be helped.
function getWidth(origRequest, image) {
  //since the true image size isn't available, guesstimate it, if upscaler was used.
  if (origRequest.use_upscale != undefined) {
    return origRequest.width*origRequest.upscale_amount;
  }
  //if(image!=undefined && image.naturalWidth>0) {
  //  return image.naturalWidth;
  //}
  return origRequest.width;
}
function getHeight(origRequest, image) {
  //since the true image size isn't available, guesstimate it, if upscaler was used.
  if (origRequest.use_upscale != undefined) {
    return origRequest.height*origRequest.upscale_amount;
  }
  //if(image!=undefined && image.naturalHeight>0) {
  //  return image.naturalHeight;
  //}
  return origRequest.height;
}

const suLabel = 'Scale Up';  //base label prefix
PLUGINS['IMAGE_INFO_BUTTONS'].push([
  { html: '<span class="scaleup-label" style="background-color:transparent;background: rgba(0,0,0,0.5)">'+
    '<span class="scaleup-tooltiptext">Click to cycle through modes - "preserve", for fewer changes to the image, '+
    ' and "Controlnet", to allow more detail. ' +
    'Clicking on a resolution will generate a new image at that resolution. \n'+
    'Click on the 3-row icon to generate 3 images, each at an increasing resolution, for max detail enhancement. \n'+
    'Click on the grid icon to generate 4 tiled images, for more resolution once stitched.</span>'
    +suLabel+':</span>', type: 'label', 
    on_click: onScaleUpLabelClick, filter: onScaleUpLabelFilter},
  { text: 'Scale Up', on_click: onScaleUpClick, filter: onScaleUpFilter },
  { text: 'Scale Up2', on_click: onScaleUpClick2, filter: onScaleUpFilter2 },
  { text: 'Scale Up MAX', on_click: onScaleUpMAXClick, filter: onScaleUpMAXFilter },
  { text: '2X', on_click: onScaleUp2xClick, filter: onScaleUp2xFilter },
  { html: '<i class="fa fa-list-ol"></i>', on_click: onScaleUpMultiClick, filter: onScaleUpMultiFilter  },
  { html: '<i class="fa-solid fa-th-large"></i>', on_click: onScaleUpSplitClick, filter: onScaleUpSplitFilter  },
  { html: '<i class="fa-solid fa-object-group"></i>', on_click: onCombineSplitClick, filter: onCombineSplitFilter }
])
/* Note: Tooltip will be removed once the label is clicked. */

const style = document.createElement('style');
style.textContent = `

/* Show the tooltip text when you mouse over the tooltip container */
.scaleup-label:hover .scaleup-tooltiptext {
  visibility: visible;
}

/* See: https://stackoverflow.com/questions/13811538/how-to-delay-basic-html-tooltip */


.scaleup-label .scaleup-tooltiptext {
  visibility: hidden;
  width: 400px;
  background-color: #444;
  color: #fff;
  text-align: center;
  border-radius: 6px;
  padding: 5px 0;
  /* Position the tooltip */
  position: absolute;
  z-index: 1;
  top: 100%;
  right: 50%;
  opacity: 1;
  transition: opacity 1s;
}

.scaleup-label .scaleup-tooltiptext::after {
  content: " ";
  position: absolute;
  top: 50%;
  right: 100%;
  /* To the left of the tooltip */
  margin-top: -5px;
  border-width: 5px;
  border-style: solid;
  border-color: transparent #545 transparent transparent;
}


/*hover with animation*/

.scaleup-label:hover .scaleup-tooltiptext {
  visibility: visible;
  animation: tooltipkeys 1s 1; //delay time
  opacity: 1;
}

@-webkit-keyframes tooltipkeys {
  0% {
    opacity: 0;
  }
  75% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}

@-moz-keyframes tooltipkeys {
  0% {
    opacity: 0;
  }
  75% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}

@-o-keyframes tooltipkeys {
  0% {
    opacity: 0;
  }
  75% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}

@keyframes tooltipkeys {
  0% {
    opacity: 0;
  }
  75% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}


.region-label .region-tooltiptext {
  visibility: hidden;
  width: 400px;
  background-color: #444;
  color: #fff;
  text-align: center;
  border-radius: 6px;
  padding: 5px 0;
  position: absolute;
  z-index: 1;
  top: 100%;
  right: 50%;
  opacity: 1;
  transition: opacity 1s;
}

.region-label:hover .region-tooltiptext {
  visibility: visible;
  animation: tooltipkeys 1s 1;
  opacity: 1;
}

/* Styled tooltips for individual Region Enhancer buttons */
.re-btn-tip-wrap {
  position: relative;
  display: inline-block;
}

.re-btn-tip-wrap .re-btn-tip {
  visibility: hidden;
  width: 180px;
  background-color: #444;
  color: #fff;
  text-align: center;
  border-radius: 6px;
  padding: 5px 8px;
  position: absolute;
  z-index: 10001;
  bottom: 130%;
  left: 50%;
  transform: translateX(-50%);
  opacity: 0;
  transition: opacity 1s;
  pointer-events: none;
  white-space: normal;
}

.re-btn-tip-wrap:hover .re-btn-tip {
  visibility: visible;
  animation: tooltipkeys 1s 1;
  opacity: 1;
}


`;
document.head.append(style);

//round to 2 decimal places
function scaleupRound(value) {
  return Math.round(value * 100) / 100;
}
const reduceFluxPromptStrength = 0.06;
const reduceKleinPromptStrength = 0.1; //Klein and Krea2 models appear to be more sensitive to prompt strength, so reduce more.
const reduceKleinNormalPromptStrength = 0.12; //could go as high as .16

// Helper function to get prompt strength modifier based on model type
function getPromptStrengthModifier(origRequest) {
  const modelName = desiredModelName(origRequest);
  const isFlux = isModelFlux(modelName);
  
  if (!isFlux) {
    return 0;
  }
  
  if (/klein|krea2|krea-2|kroma/i.test(modelName)) {
    return scaleUpPreserve ? reduceKleinPromptStrength : reduceKleinNormalPromptStrength;
  }
  
  return reduceFluxPromptStrength;
}

//Javascript doesn't have enums
const SCALEUP_NORMAL = 0;
const SCALEUP_PRESERVE = 1;
const SCALEUP_CONTROLNET = 2;
const SCALEUP_PRESERVE_CONTROLNET = 3;

var scaleUpPreserve = false;
var scaleUpControlNet = false;
var scaleUpSelection = SCALEUP_NORMAL;

function onScaleUpLabelClick(origRequest, image) {
  scaleUpSelection = (scaleUpSelection+1) % 4;
  scaleUpPreserve = scaleUpSelection==SCALEUP_PRESERVE || scaleUpSelection==SCALEUP_PRESERVE_CONTROLNET;
  scaleUpControlNet = scaleUpSelection==SCALEUP_CONTROLNET || scaleUpSelection==SCALEUP_PRESERVE_CONTROLNET;

  //SDXL doesn't support controlnet for img2img, so reset the counter for SDXL if controlnet was selected.
  //if(scaleUpControlNet){
    //var desiredModel=desiredModelName(origRequest);
    // if (isModelXl(desiredModel)) {
      // scaleUpPreserve = false;
      // scaleUpControlNet = false;
      // scaleUpSelection = SCALEUP_NORMAL;
    // }
  //}
  //update current labels
  for (var index=0; index<document.getElementsByClassName("scaleup-label").length;index++) {
    document.getElementsByClassName("scaleup-label")[index].innerText=scaleupLabel(!scaleUpMAXFilter(origRequest, image));
  }
};

//________________________________________________________________________________________________________________________________________

function onScaleUpClick(origRequest, image) {
  clearPendingRegionSave(image);
  scaleUpOnce(origRequest, image, true, scalingIncrease1) ;
}

function onScaleUpClick2(origRequest, image) {
  clearPendingRegionSave(image);
  scaleUpOnce(origRequest, image, true, scalingIncrease2) ;
}


function scaleUpFilter(origRequest, image, scalingIncrease) {
  let result = false
  if (getHeight(origRequest, image)==getWidth(origRequest, image) ) { //if square image
    return getHeight(origRequest, image)<MaxSquareResolution;
  }
  else {      //check table for valid entries, otherwise disable button
      resTable.forEach(function(item){
      if (item[0]==getHeight(origRequest, image) && 
          item[1]==getWidth(origRequest, image))
          {
          return true;
          }
      })
  }
  //Additionally, allow additional scaling -- if not already at max, and if requested resolution doesn't equal what we already have, we should be OK.
  if (scaleUpMAXFilter(origRequest, image) && getHeight(origRequest, image)!=ScaleUpMax(getHeight(origRequest, image),scalingIncrease)
     && scalingIncrease<scaleUpMaxScalingRatio(origRequest, image) ) {
      result=true;
  }
  return result;
}
function onScaleUpFilter(origRequest, image) {
  // this is an optional function. return true/false to show/hide the button
  // if this function isn't set, the button will always be visible
  let result = scaleUpFilter(origRequest, image, scalingIncrease1);

   //Optional display of resolution
  if (result==true) {
    this.text = scaleUp(getWidth(origRequest, image), getHeight(origRequest, image), scalingIncrease1) + ' x ' +
      scaleUp(getHeight(origRequest, image), getWidth(origRequest, image), scalingIncrease1);
  }
  return result;
}
function onScaleUpRegionFilter(origRequest, image) {
  // this is an optional function. return true/false to show/hide the button
  // if this function isn't set, the button will always be visible

  return true; //always show region scale up
}

/**
 * Handle undo button click - reverts image to previous state
 * @param {Object} origRequest - The original request object
 * @param {HTMLImageElement} image - The image element to undo
 */
function onUndoImageChange(origRequest, image) {
  try {
    const success = undoImageChange(image);
    if (success) {
      scaleupLog(`[UndoButton] Successfully reverted image to previous version`);
      // Refresh button state after undo to hide it if no more history
      refreshUndoButtonState(image);
    } else {
      scaleupLog(`[UndoButton] No previous versions available to undo`);
    }
  } catch (err) {
    scaleupError('onUndoImageChange failed', err);
  }
}

/**
 * Filter function for undo button - only show if history is available
 * Returns false to prevent button creation if no history exists
 * @param {Object} origRequest - The original request object
 * @param {HTMLImageElement} image - The image element
 * @returns {boolean} True to allow button creation, false to prevent it
 */
function onUndoImageFilter(origRequest, image) {
  // Don't create button initially if no history
  // refreshUndoButtonState will create it when history becomes available
  return hasImageHistory(image);
}

/**
 * Click handler for the Redo button
 * @param {Object} origRequest - The original request object
 * @param {HTMLImageElement} image - The image element to redo
 */
function onRedoImageChange(origRequest, image) {
  try {
    const success = redoImageChange(image);
    if (success) {
      scaleupLog(`[RedoButton] Successfully re-applied change`);
      refreshUndoButtonState(image);
    } else {
      scaleupLog(`[RedoButton] No redo history available`);
    }
  } catch (err) {
    scaleupError('onRedoImageChange failed', err);
  }
}

/**
 * Filter function for redo button - only show if redo history is available
 * @param {Object} origRequest - The original request object
 * @param {HTMLImageElement} image - The image element
 * @returns {boolean} True to allow button creation, false to prevent it
 */
function onRedoImageFilter(origRequest, image) {
  return hasImageRedoHistory(image);
}

function onScaleUpFilter2(origRequest, image) {
  // this is an optional function. return true/false to show/hide the button
  // if this function isn't set, the button will always be visible
  let result = scaleUpFilter(origRequest, image, scalingIncrease2);

  var nextHeight=scaleUp(getWidth(origRequest, image), getHeight(origRequest, image), scalingIncrease2);
  //If we happen to be the same size as the other button (such as when at max square size, or if there's an overlap between the 
  //table and the calculated result), remove this button to ease confusing.
  if (nextHeight==scaleUp(getWidth(origRequest, image), getHeight(origRequest, image), scalingIncrease1)) {
    result=false;
  }

   //Optional display of resolution
  if (result==true) {
    this.text = nextHeight + ' x ' +
      scaleUp(getHeight(origRequest, image), getWidth(origRequest, image), scalingIncrease2);
  }
  
  return result;
}

function onScaleUpLabelFilter(origRequest, image) {
  let result=scaleUpFilter(origRequest, image) || scaleUpMAXFilter(origRequest, image);

  var text = scaleupLabel(!result);
  this.html = this.html.replace(/Scale Up.*:/,text);

  return true;
}
function scaleupLabel(atMaxRes) 
{
  var text;
  if (!scaleUpPreserve) {
    text = suLabel;
  }
  else {
    text = suLabel+' (preserve)';
  }
  if (scaleUpControlNet) {
    text = text+' (Controlnet)';
  }
  //At max resolution, we can no longer do the normal scaleup, but we can still split -- offer a reminder
  if (atMaxRes) {
    text += ' - Split 4x'
  }
  text += ':'; //Always end with a colon, as we search on that
  return text;
}
//________________________________________________________________________________________________________________________________________

const pixelChunkSize=8; //With older ED, used to have to use chunks of 64 pixels.
//Need a settings option to choose between these 2 options.
//Latent Upscaler still needs chunks of 64
function ScaleUp64(dimension, ratio) {
  return Math.round(((dimension*ratio)+32)/64)*64-64;
}
function ScaleUpMax(dimension, ratio) {
  if (ScaleUpSettings.pixelChunks === "64") {
    return ScaleUp64(dimension, ratio);
  } else if (ScaleUpSettings.pixelChunks === "16") {
    // Use 16 pixel chunks
    return Math.round(((dimension*ratio)+8)/16)*16-16;
  }
  return Math.round(((dimension*ratio)+pixelChunkSize/2)/pixelChunkSize)*pixelChunkSize-pixelChunkSize;
}

function onScaleUpMAXClick(origRequest, image) {
  clearPendingRegionSave(image);
  // if (origRequest._debug_quadrant) {
  //   console.log(`[SPLIT DEBUG] onScaleUpMAXClick called for ${origRequest._debug_quadrant}`);
  //   console.log(`[SPLIT DEBUG] image.src length: ${image.src.length}, first 100: ${image.src.substring(0, 100)}`);
  // }
  
  var desiredModel=desiredModelName(origRequest);

  var isXl=false;
  var isTurbo=isModelTurbo(desiredModel, origRequest.use_lora_model);
  var isFlux = isModelFlux(desiredModel) || origRequest.guidance_scale==1;  //Flux can handle fewer steps

  var maxRes=maxTotalResolution;
  if (isFlux) {
    maxRes=maxTotalResolutionFlux;
  }
  else if (isModelXl(desiredModel)) {
    maxRes=maxTotalResolutionXL;
    isXl=true;
  }

  

  //image.naturalWidth & Height don't exist when called from "split click".  The *2 only makes sense when doing the split.
  const imageWidth = image.naturalWidth==0?origRequest.width:image.naturalWidth;
  const imageHeight = image.naturalHeight==0?origRequest.height:image.naturalHeight;
  //Only if using "split" and not using max split size, use a ratio of 1 to use current image size.
  var ratio=origRequest.scaleUpSplit ? ((ScaleUpSettings.useMaxSplitSize)? Math.min(2.5, maxRatio(maxRes,imageHeight,imageWidth)):2):   //for the tile split
    maxRatio(maxRes,imageHeight,imageWidth);                                                                                       //for max size click
  let newTaskRequest = getCurrentUserRequest();
  newTaskRequest.reqBody = Object.assign({}, origRequest, {
    init_image: image.src,
    prompt_strength: scaleupRound(((origRequest.scaleUpSplit || isXl || isFlux)? (scaleUpPreserve ? 0.13 : 0.25):(scaleUpPreserve ? 0.15 : 0.3)) - getPromptStrengthModifier(origRequest)),  //Lower this number to make results closer to the original
    // - 0.35 makes minor variations that can include facial expressions and details on objects -- can make image better or worse
    // - 0.15 sticks pretty close to the original, adding detail

    //The rounding takes it to the nearest 64, which defines the resolutions available.  This will choose values that are not in the UI.
    width: ScaleUpMax(imageWidth,ratio),
    height: ScaleUpMax(imageHeight,ratio),
    //guidance_scale: Math.max(origRequest.guidance_scale,10), //Some suggest that higher guidance is desireable for img2img processing
    //num_inference_steps: (isTurbo)? 25 : Math.min(parseInt(origRequest.num_inference_steps) + 50, 80),  //large resolutions combined with large steps can cause an error
//    num_inference_steps: (isTurbo)?  (isFlux)? 15:22  :  (isFlux)? 33:75,  //large resolutions combined with large steps can cause an error
    num_inference_steps: stepsToUse(origRequest.num_inference_steps, isFlux, isTurbo, isXl),
    num_outputs: 1,
    output_format: outputFormatField.value,  //a loaded JPEG's format must not override the UI setting
    use_vae_model: desiredVaeName(origRequest),
    use_text_encoder_model : desiredTextEncoderName(origRequest),

    //?use_upscale: 'None',
    //tiling: "none", //if doing scaleUpSplit, don't want to double-tile.
    //Using a new seed will allow some variation as it up-sizes; if results are not ideal, rerunning will give different results.
    seed: Math.floor(Math.random() * 10000000)  //Remove or comment-out this line to retain original seed when resizing
  })

  //For the split, we need to know the ratio for stitching.
  newTaskRequest.reqBody.ScaleUpSplitRatio = ratio;

  // Doing img2img at larger sizes with a reference image will greatly increase the time to generate.
  delete newTaskRequest.reqBody.ref_images;  // Remove reference image; if model has changed, new model may not support it.

  return processTaskRequest(newTaskRequest, image, isFlux, isXl, desiredModel, origRequest)
    .then(() => createTask(newTaskRequest))
    .catch(err => console.error('Error in processTaskRequest:', err));

}

function scaleUpMaxScalingRatio(origRequest, image) {
  var scaleUpMaxRatio;
  var maxRes=maxTotalResolution;
  if (isModelFlux(desiredModelName(origRequest))) { 
    maxRes=maxTotalResolutionFlux;
  }
  else if (isModelXl(desiredModelName(origRequest))) { //$("#editor-settings #stable_diffusion_model").val())) {  //origRequest.use_stable_diffusion_model
    maxRes=maxTotalResolutionXL;
  }

  scaleUpMaxRatio=Math.sqrt(maxRes/(getHeight(origRequest, image)*getWidth(origRequest, image)));
  return scaleUpMaxRatio;
}

function scaleUpMAXFilter(origRequest, image) {
  let result = false;
  // var scaleUpMaxRatio;
  // var maxRes=maxTotalResolution;
  // if (isModelXl(desiredModelName(origRequest))) { //$("#editor-settings #stable_diffusion_model").val())) {  //origRequest.use_stable_diffusion_model
  //   maxRes=maxTotalResolutionXL;
  // }

  // scaleUpMaxRatio=Math.sqrt(maxRes/(getHeight(origRequest, image)*getWidth(origRequest, image)));
  if (ScaleUpMax(getHeight(origRequest, image), scaleUpMaxScalingRatio(origRequest, image)) > getHeight(origRequest, image)) {  //if we already matched the max resolution, we're done.
    result=true;
  }
  return result;
}
function onScaleUpMAXFilter(origRequest, image) {
  // this is an optional function. return true/false to show/hide the button
  // if this function isn't set, the button will always be visible
  let result = scaleUpMAXFilter(origRequest, image);
  
  //Optional display of resolution
  if (result==true) {
      this.text = ScaleUpMax(getWidth(origRequest, image), scaleUpMaxScalingRatio(origRequest, image)) + ' x ' +
      ScaleUpMax(getHeight(origRequest, image), scaleUpMaxScalingRatio(origRequest, image));
  }
  return result;
}
//________________________________________________________________________________________________________________________________________
//ESRGAN or Latent upscaler, preferably 2x
const delay = ms => new Promise(res => setTimeout(res, ms));

//The backend (e.g. SDKit3) may ignore the requested scale and return its model's native size (4x).
//If so, resize the result to the requested size.
async function resizeToScale(image, origWidthBeforeUpscale, origHeightBeforeUpscale, scale) {
  try {
    await image.decode();
  } catch (e) {
    return;
  }
  const targetWidth = Math.round(origWidthBeforeUpscale * scale);
  const targetHeight = Math.round(origHeightBeforeUpscale * scale);
  if (image.naturalWidth === targetWidth && image.naturalHeight === targetHeight) {
    return;
  }
  scaleupLog('Upscaler returned ' + image.naturalWidth + 'x' + image.naturalHeight + ', resizing to ' + targetWidth + 'x' + targetHeight);

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, targetWidth, targetHeight);
  image.src = canvas.toDataURL("image/png");
  await image.decode().catch(() => {});
}

const asyncFunctionCall = async (origRequest, image, tools, origWidthBeforeUpscale, origHeightBeforeUpscale, scale) => {
  //while the spinner tool is still visible, wait.
  while (!tools.spinner.classList.contains("displayNone"))
  {
    await delay(3000);
  }
  await resizeToScale(image, origWidthBeforeUpscale, origHeightBeforeUpscale, scale);
  scaleUpOnce(origRequest, image, false) ;
};

function onScaleUp2xClick(origRequest, image, e, tools) {
  clearPendingRegionSave(image);
  //first, run the latent 2x upscale.
  let path = upscaleModelField.value;
  let scale = 2;
  const origWidthBeforeUpscale = image.naturalWidth;
  const origHeightBeforeUpscale = image.naturalHeight;

  let filterName = path.toLowerCase().includes("realesrgan") ? "realesrgan" : "latent_upscaler";
  
  let statusText = "Upscaling by " + scale + "x using " + filterName;
  applyInlineFilter(filterName, path, { [filterName]: { scale: scale } }, image, statusText, tools)
  // older ED used { scale: scale } for the parameter

  // poll until latent upscaler finishes

  asyncFunctionCall(origRequest, image, tools, origWidthBeforeUpscale, origHeightBeforeUpscale, scale);
};

//Back in the days of SD 1.x, there was a benefit for increasing steps for larege img2img runs.
//SDXL and Flux don't seem to require as much of a boost. 
//Note that the "real" steps are reduced  by the prompt-strength, so  the actual steps run are fewer than it seems.
//For SDXL, 50 steps is a bit more refined than 30.  8 steps still shows a lot of latant noise.
//For SDXL Lightning, 5 vs 15, the eyes are more refined, but otherwise, very subtle changes.
//For Flux Schnell, 8 steps looks OK, but 15 has a bit more detail.
function stepsToUse(defaultSteps, isFlux, isTurbo, isXl) {
  let steps=parseInt(defaultSteps);
  
    
  // If using input steps, use the input steps field value instead of original image steps
  if (ScaleUpSettings.useInputSteps) {
    steps = parseInt(numInferenceStepsField.value);
    //just use given steps, but don't let the steps fall too low.
    if (isFlux) {
      steps = Math.max(steps, (isTurbo)?8:15);
    }
    else /* SD 1.x & SDXL*/ {
      steps = Math.max(steps, (isTurbo)?8:25);
    }
  }
  else { //more steps for quality (default)
    if (isFlux) {  //need to test isFlux first
      if (isTurbo) {
        steps = Math.min(steps+10, 18);
      }
      else {
        steps = Math.min(steps+10, 33);
      }
    }
    else if (isXl) {
      if (isTurbo) {
        steps = Math.min(steps+10, 25);
      }
      else {
        steps = Math.min(steps+15, 50);
      }
    }
    else /* SD 1.x */ {
      //SD 1.x needs more steps to keep the quality up
      if (isTurbo) {
        steps = Math.min(steps+10, 25);
      }
      else {
        steps = Math.min(steps+20, 75);
      }
    }
  }

  
  return steps;
}


function scaleUpOnce(origRequest, image, doScaleUp, scalingIncrease) {
  var desiredModel=desiredModelName(origRequest);

  var isXl=false;
  var isTurbo=isModelTurbo(desiredModel, origRequest.use_lora_model);
  var isFlux = isModelFlux(desiredModel) || origRequest.guidance_scale==1;  //Flux can handle fewer steps
  //var maxRes=maxTotalResolution;
  if (isModelXl(desiredModel)) {
    //maxRes=maxTotalResolutionXL;
    isXl=true;
  }
//If desired model has changed from prior run, set a flag.  If it has changed, set the reqBody element ref_images to undefined, to remove the reference image, in case the new model doesn't support it.
  const modelChanged = desiredModel !== origRequest.use_stable_diffusion_model;
  let newTaskRequest = getCurrentUserRequest();
  newTaskRequest.reqBody = Object.assign({}, origRequest, {
    init_image: image.src,
    prompt_strength: scaleupRound(((origRequest.scaleUpSplit || isXl || isFlux)? (scaleUpPreserve ? 0.11 : 0.25):(scaleUpPreserve ? 0.15 : 0.33))
      + (doScaleUp?.05:0) - getPromptStrengthModifier(origRequest)), // + (ScaleUpSettings.resizeImage?.03:0), 
    //Lower prompt_strength to make results closer to the original
    // - 0.35 makes minor variations that can include facial expressions and details on objects -- can make image better or worse
    // - 0.15 sticks pretty close to the original, adding detail

    //This will choose values that are not in the UI.
    width: doScaleUp? scaleUp(image.naturalWidth, image.naturalHeight, scalingIncrease):image.naturalWidth,
    height: doScaleUp? scaleUp(image.naturalHeight, image.naturalWidth, scalingIncrease):image.naturalHeight,
    //guidance_scale: Math.max(origRequest.guidance_scale,10), //Some suggest that higher guidance is desireable for img2img processing
    num_inference_steps: stepsToUse(origRequest.num_inference_steps, isFlux, isTurbo, isXl),
//    num_inference_steps: (isTurbo)?  Math.min(parseInt(origRequest.num_inference_steps) + 15, (isFlux)? 15:22)
//      : Math.min(parseInt(origRequest.num_inference_steps) + ((isFlux)? 15:25), (isFlux)? 33:75),  //large resolutions combined with large steps can cause an error
    num_outputs: 1,
    output_format: outputFormatField.value,  //a loaded JPEG's format must not override the UI setting
    use_vae_model: desiredVaeName(origRequest),
    use_text_encoder_model : desiredTextEncoderName(origRequest),
    //??use_upscale: 'None',
    //tiling: "none", //if doing scaleUpSplit, don't want to double-tile.
    //Using a new seed will allow some variation as it up-sizes; if results are not ideal, rerunning will give different results.
    seed: Math.floor(Math.random() * 10000000)  //Remove or comment-out this line to retain original seed when resizing
  })

  //if (modelChanged) {
  // Doing img2img at larger sizes with a reference image will greatly increase the time to generate.
  delete newTaskRequest.reqBody.ref_images;  // Remove reference image; if model has changed, new model may not support it.
  //}

  //The Lanczos filter is time-consuming, so bump this into the background.  It doesn't run in parallel, but frees up the UI for a moment.
  setTimeout(async () => {
    try {
      await processTaskRequest(newTaskRequest, image, isFlux, isXl, desiredModel, origRequest);
      createTask(newTaskRequest);
    } catch (err) {
      console.error('Error in processTaskRequest:', err);
    }
  }, 1);
  //return newTaskRequest.reqBody.seed; //could use for region enhancer
}

// sharpen image, from Bing CoPilot, after correcting for rounding and edge pixels
// USAGE:
//    sharpen(context, width, height, amount)
//  amount: [0.0, 1.0]
// This is similar to https://stackoverflow.com/questions/20316680/javascript-sharpen-image-and-edge-detection-not-working;
// but without the edge-pixel problem.

function sharpen(ctx, width, height, amount) {
  const weights = [
      0, -1, 0,
      -1, 5, -1,
      0, -1, 0
  ];

  const side = Math.round(Math.sqrt(weights.length));
  const halfSide = Math.floor(side / 2);
  const src = ctx.getImageData(0, 0, width, height);
  const sw = src.width;
  const sh = src.height;
  const srcPixels = src.data;
  const output = ctx.createImageData(sw, sh);
  const dstPixels = output.data;
  
  // Firefox compatibility: ensure we have valid data
  if (!srcPixels || srcPixels.length === 0) {
    console.warn('Firefox: Invalid image data in sharpen function');
    return;
  }

  for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
          const dstOff = (y * sw + x) * 4;
          let r = 0, g = 0, b = 0;

          for (let cy = 0; cy < side; cy++) {
              for (let cx = 0; cx < side; cx++) {
                  const scy = Math.min(sh - 1, Math.max(0, y + cy - halfSide));
                  const scx = Math.min(sw - 1, Math.max(0, x + cx - halfSide));
                  const srcOff = (scy * sw + scx) * 4;
                  const wt = weights[cy * side + cx];

                  r += srcPixels[srcOff] * wt;
                  g += srcPixels[srcOff + 1] * wt;
                  b += srcPixels[srcOff + 2] * wt;
              }
          }

          // FIX: Blend with original source pixel, not destination (which is empty/zero)
          // This was causing grid artifacts by blending with zeros
          const originalSrcOff = (y * sw + x) * 4;
          dstPixels[dstOff] = Math.max(0, Math.min(255, Math.round(r * amount + srcPixels[originalSrcOff] * (1 - amount))));
          dstPixels[dstOff + 1] = Math.max(0, Math.min(255, Math.round(g * amount + srcPixels[originalSrcOff + 1] * (1 - amount))));
          dstPixels[dstOff + 2] = Math.max(0, Math.min(255, Math.round(b * amount + srcPixels[originalSrcOff + 2] * (1 - amount))));
          dstPixels[dstOff + 3] = srcPixels[originalSrcOff + 3]; // alpha channel
      }
  }

  ctx.putImageData(output, 0, 0);
}


//Contrast from:
//https://stackoverflow.com/questions/10521978/html5-canvas-image-contrast
//https://jsfiddle.net/88k7zj3k/6/

function contrastImage(imageData, contrast) {  // contrast as an integer percent  
  var data = imageData.data;  // original array modified, but canvas not updated
  
  // Firefox compatibility: validate data
  if (!data || data.length === 0) {
    console.warn('Firefox: Invalid image data in contrast function');
    return imageData;
  }
  
  contrast *= 2.55; // or *= 255 / 100; scale integer percent to full range
  var factor = (255 + contrast) / (255.01 - contrast);  //add .1 to avoid /0 error

  for(var i=0;i<data.length;i+=4)  //pixel values in 4-byte blocks (r,g,b,a)
  {
      // Firefox compatibility: ensure values are within bounds
      data[i] = Math.max(0, Math.min(255, factor * (data[i] - 128) + 128));     //r value
      data[i+1] = Math.max(0, Math.min(255, factor * (data[i+1] - 128) + 128)); //g value
      data[i+2] = Math.max(0, Math.min(255, factor * (data[i+2] - 128) + 128)); //b value
  }
  return imageData;  //optional (e.g. for filter function chaining)
}

function onScaleUp2xFilter(origRequest, image) {
  // this is an optional function. return true/false to show/hide the button
  // if this function isn't set, the button will always be visible

  //If resolution too large for latent upscaler, don't display
  if (getWidth(origRequest, image) * getHeight(origRequest, image) > maxLatentUpscaler)
    return false;

  //If already at max res, do not display.
  let result = scaleUpMAXFilter(origRequest, image);
  
  return result;
}

//________________________________________________________________________________________________________________________________________

const splitOverlap = 64;  //This can be modified by increments/decrements of 64, as desired

function  onScaleUpSplitClick(origRequest, image) {
  clearPendingRegionSave(image);

//split original image into 4 overlapping pieces
//For each split piece, run ScaleUp MAX
//In a perfect world, merge together and display locally -- for now, leave it as an external process

const canvasWidth = Math.floor(image.naturalWidth/2)+splitOverlap;
const canvasHeight = Math.floor(image.naturalHeight/2)+splitOverlap;

// Helper function to process each quadrant with complete isolation
function processQuadrant(sourceX, sourceY, quadrantName) {
  return new Promise((resolve) => {
    let canvas = document.createElement("canvas");
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    let ctx = canvas.getContext("2d");
    ctx.drawImage(image,
      sourceX, sourceY, canvasWidth, canvasHeight, //source 
      0, 0, canvasWidth, canvasHeight //destination
    );
    
    // console.log(`[SPLIT DEBUG] ${quadrantName} - Drawing from source (${sourceX}, ${sourceY}) size (${canvasWidth}, ${canvasHeight})`);
    
    const dataUrl = canvas.toDataURL('image/png');
    // console.log(`[SPLIT DEBUG] ${quadrantName} - DataURL length: ${dataUrl.length}, first 100 chars: ${dataUrl.substring(0, 100)}`);
    
    let taskRequest = getCurrentUserRequest();
    taskRequest.reqBody = Object.assign({}, origRequest, {
      width: canvasWidth,
      height: canvasHeight,
      scaleUpSplit: true,
      // _debug_quadrant: quadrantName  // Debug marker  //just for testing -- can remove
    });
    
    const img = new Image();
    img.onload = async function() {
      // console.log(`[SPLIT DEBUG] ${quadrantName} - Image loaded, calling onScaleUpMAXClick`);
      // Capture variables in closure to ensure isolation
      const capturedRequest = taskRequest.reqBody;
      const capturedImage = img;
      
      // Wait for processing to complete
      await onScaleUpMAXClick(capturedRequest, capturedImage);
      // console.log(`[SPLIT DEBUG] ${quadrantName} - Processing complete`);
      resolve();
    };
    img.src = dataUrl;
  });
}

// Process quadrants sequentially to avoid web worker conflicts
let processingQueue = Promise.resolve();
processingQueue = processingQueue
  .then(() => processQuadrant(0, 0, "UPPER_LEFT"))
  .then(() => processQuadrant(0, canvasHeight - splitOverlap*2, "LOWER_LEFT"))
  .then(() => processQuadrant(canvasWidth - splitOverlap*2, 0, "UPPER_RIGHT"))
  .then(() => processQuadrant(canvasWidth - splitOverlap*2, canvasHeight - splitOverlap*2, "LOWER_RIGHT"))
  .then(() => scaleupLog("[SPLIT DEBUG] All quadrants processed"))
  .catch(err => console.error("[SPLIT DEBUG] Error processing quadrants:", err));

}

function  onScaleUpSplitFilter(origRequest, image) {
  const minSize = getSplitFilterMinSize();
  if (minSize === null) return true;  // <=6 GB VRAM: always allow split
  if (Math.min(getWidth(origRequest, image), getHeight(origRequest, image)) >= minSize)
  {
    return true;
  }
  else
    return false;
}
//________________________________________________________________________________________________________________________________________

const numScaleUps = 3;
function onScaleUpMultiClick(origRequest, image) {
  clearPendingRegionSave(image);
  if (origRequest.MultiScaleUpCount == undefined) {
    origRequest.MultiScaleUpCount = numScaleUps-1;
    scaleUpOnce(origRequest, image, true, scalingIncrease1) ;
    delete origRequest.MultiScaleUpCount;  //remove embedded count so that we can have a fresh start with this image
  }
}

function  onScaleUpMultiFilter(origRequest, image) {
  let scale = (origRequest.MultiScaleUpCount==1)?scalingIncrease2:scalingIncrease1;  //Make the final size-up larger
  //If we've reached the max (with the scaling increase), stop processing
  if (!scaleUpFilter(origRequest, image, scale)) {
    delete origRequest.MultiScaleUpCount; //needed?
    return false;
  }

  //If we're here, we must have just finished a generation.  If doing multi-scaleup, trigger the next one.
  if (origRequest.MultiScaleUpCount != undefined && origRequest.MultiScaleUpCount>0) {
    origRequest.MultiScaleUpCount--;
    image.onload = function(){
      scaleUpOnce(origRequest, image, true, scale);
      delete origRequest.MultiScaleUpCount;  //remove embedded count so that we can have a fresh start with this image
    }
  }

  return true;
}

//________________________________________________________________________________________________________________________________________
function onCombineSplitClick(origRequest, image) {
  // Find all images from the same split operation
  const images = findSplitImages(image, false);
  if (images.length !== 4) {
    alert('Could not find all 4 split images. Make sure all images from the split operation are still visible.');
    return;
  }

  // Create canvas for combined image
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Calculate dimensions
  const pieceWidth = image.naturalWidth; //images[0].naturalWidth;
  const pieceHeight = image.naturalHeight; //images[0].naturalHeight;
  
  var ratio=2;
  if (origRequest.ScaleUpSplitRatio != undefined) {
    ratio = origRequest.ScaleUpSplitRatio;
  }
  
  const overlap = splitOverlap*2;

  // Set canvas size to accommodate all pieces
  canvas.width = pieceWidth * 2 - overlap * ratio;
  canvas.height = pieceHeight * 2 - overlap * ratio;

  // Draw each piece in its position
  // Upper left
  ctx.drawImage(images[0], 0, 0);
  
  // Lower left - blend with upper left
  ctx.globalCompositeOperation = 'source-over';
  // Draw only the non-overlapping part first
  ctx.globalAlpha = 1;
  ctx.drawImage(images[1], 0, overlap*ratio /*pieceHeight*/, pieceWidth, pieceHeight - overlap*ratio, 0, pieceHeight, pieceWidth, pieceHeight - overlap*ratio);
  // Then blend the overlap region
  for (let y = 0; y < overlap*ratio; y++) {
    const alpha = parseFloat(y) / parseFloat(overlap*ratio); // Ensure floating point division
    ctx.globalAlpha = alpha; //scaleupRound(alpha); // Use our rounding function
    ctx.drawImage(images[1], 0, y, pieceWidth, 1, 0, pieceHeight - overlap*ratio + y, pieceWidth, 1);
  }
  ctx.globalAlpha = 1;
  
  // Upper right - blend with upper left
  ctx.globalCompositeOperation = 'source-over';
  // Draw only the non-overlapping part first
  ctx.globalAlpha = 1;
  ctx.drawImage(images[2], overlap*ratio /*pieceWidth*/, 0, pieceWidth - overlap*ratio, pieceHeight, pieceWidth, 0, pieceWidth - overlap*ratio, pieceHeight);
  // Then blend the overlap region
  for (let x = 0; x < overlap*ratio; x++) {
    const alpha = parseFloat(x) / parseFloat(overlap*ratio); // Ensure floating point division
    ctx.globalAlpha = alpha; //scaleupRound(alpha); // Use our rounding function
    ctx.drawImage(images[2], x, 0, 1, pieceHeight, pieceWidth - overlap*ratio + x, 0, 1, pieceHeight);
  }
  ctx.globalAlpha = 1;
  
  // Lower right - blend with all three
  ctx.globalCompositeOperation = 'source-over';
  // Draw only the non-overlapping part first
  ctx.globalAlpha = 1;
  ctx.drawImage(images[3], overlap*ratio /*pieceWidth*/, overlap*ratio /*pieceHeight*/, pieceWidth - overlap*ratio, pieceHeight - overlap*ratio, 
               pieceWidth, pieceHeight, pieceWidth - overlap*ratio, pieceHeight - overlap*ratio);
  // This only does the center "corner"
  for (let y = 0; y < overlap*ratio; y++) {
    for (let x = 0; x < overlap*ratio; x++) {
      const alphaY = parseFloat(y) / parseFloat(overlap*ratio); // Ensure floating point division
      const alphaX = parseFloat(x) / parseFloat(overlap*ratio); // Ensure floating point division
      ctx.globalAlpha = Math.min(alphaX, alphaY); //scaleupRound(Math.min(alphaX, alphaY)); // Use our rounding function
      ctx.drawImage(images[3], x, y, 1, 1, pieceWidth - overlap*ratio + x, pieceHeight - overlap*ratio + y, 1, 1);
    }
  }
  // Blend the remaining overlap region from top to bottom
  for (let y = 0; y < overlap*ratio; y++) {
    const alpha = parseFloat(y) / parseFloat(overlap*ratio); // Ensure floating point division
    ctx.globalAlpha = alpha; // scaleupRound(alpha); // Use our rounding function
    ctx.drawImage(images[3], overlap*ratio, y, pieceWidth - (overlap*ratio), 1, pieceWidth, pieceHeight - overlap*ratio + y, pieceWidth - (overlap*ratio), 1);
  }
  // Blend the remaining overlap region from left to right
  for (let x = 0; x < overlap*ratio; x++) {
    const alpha = parseFloat(x) / parseFloat(overlap*ratio); // Ensure floating point division
    ctx.globalAlpha = alpha; //scaleupRound(alpha); // Use our rounding function
    ctx.drawImage(images[3], x, overlap*ratio, 1, pieceHeight - (overlap*ratio), pieceWidth - overlap*ratio + x, pieceHeight, 1, pieceHeight - (overlap*ratio));
  }
  ctx.globalAlpha = 1;

  // Reset composite operation
  ctx.globalCompositeOperation = 'source-over';

  // Create new image from canvas
  const combinedImage = new Image();
  combinedImage.src = canvas.toDataURL('image/png');

  // Create a temporary link element to trigger download
  const link = document.createElement('a');
  link.href = combinedImage.src;
  
  let underscoreName = origRequest.prompt.replace(/[^a-zA-Z0-9]/g, "_");
  underscoreName = underscoreName.substring(0, 50);

  // name and the top level metadata
  link.download = underscoreName + '-combined-split-'+ new Date().getTime() + '.png';
  //link.download = //'combined-split-' + new Date().getTime() + '.png';
  
  // Add link to DOM temporarily
  document.body.appendChild(link);
  
  // Trigger download
  link.click();
  
  // Clean up
  document.body.removeChild(link);
}

function onCombineSplitFilter(origRequest, image) {
  // Only show button if we can find split images
  const images = findSplitImages(image, true);
  return images.length === 4;
}

function findSplitImages(image, filter) {
  // Get all image containers
  const containers = document.querySelectorAll('[id^="imageTaskContainer-"]');
  const images = [];

  // Get the seed and timestamp of the selected image
  const selectedContainer = image.closest('[id^="imageTaskContainer-"]');
  const selectedTimestamp = parseInt(selectedContainer.id.split('-')[1]);
  const selectedSeed = selectedContainer.querySelector('.seed-value')?.textContent;

  // Find images that were generated close together in time
  const timestamps = Array.from(containers).map(container => {
    const timestamp = parseInt(container.id.split('-')[1]);
    return { container, timestamp };
  }).sort((a, b) => a.timestamp - b.timestamp);  //this order is important for knowing the proper sequence for combining

  // Look for groups of 4 images generated within 15 seconds of each other
  //(15 sounds like a long time, but the resize on 4 large images can take some CPU time.)
  for (let i = 0; i < timestamps.length - 3; i++) {
    const group = timestamps.slice(i, i + 4);
    if (group[3].timestamp - group[0].timestamp < 15000) {
      // Found a potential group, check if they have similar dimensions
      const groupImages = group.map(g => {
        // Get all images in the container and select the last one (full-size image)
        const imgs = g.container.querySelectorAll('img');
        return (filter) ? imgs[1] : imgs[imgs.length - 1]; // Last image is the full-size one
      });
      
      // Check if the selected image is in this group
      const selectedImageInGroup = group.some(g => 
        g.timestamp === selectedTimestamp && 
        g.container.querySelector('.seed-value')?.textContent === selectedSeed
      );

      if (selectedImageInGroup && groupImages.every(img => img && 
          Math.abs(img.naturalWidth - groupImages[0].naturalWidth) < 10 &&
          Math.abs(img.naturalHeight - groupImages[0].naturalHeight) < 10)) {
        images.push(...groupImages);
        break;
      }
    }
  }

  return images;
}

async function processTaskRequest(newTaskRequest, image, isFlux, isXl, desiredModel, origRequest, imageWidth, imageHeight, cropOriginX = 0, cropOriginY = 0) {
  const isKlein = /klein/i.test(desiredModelName(origRequest));

  // Allow optional dimensions to override image.naturalWidth/Height (useful for region crops)
  const imgWidth = imageWidth || image.naturalWidth;
  const imgHeight = imageHeight || image.naturalHeight;
  //but it can be useful to carry-forward while scaling-up (such as to preserve fingers), so it's left as a user option.
  if (!ScaleUpSettings.reuseControlnet) {
    delete newTaskRequest.reqBody.use_controlnet_model;
    delete newTaskRequest.reqBody.control_filter_to_apply;
    delete newTaskRequest.reqBody.control_image;
  }
  //If using controlnet --SDXL now supported
  if (scaleUpControlNet /* && !isXl*/) {
    //delete newTaskRequest.reqBody.control_filter_to_apply;

    //to avoid "halo" artifacts, need to soften the image before passing to control image.
    //create working canvas
    let canvasSoft = document.createElement("canvas");
    canvasSoft.width = imgWidth; //*1.75;
    canvasSoft.height = imgHeight; //*1.75;
    let ctx2 = canvasSoft.getContext("2d", {
      willReadFrequently: true,
      alpha: false // Firefox optimization
    });

    ctx2.filter = "blur(1.5px)"; // Adjust the blur radius 



    // get the image data of the canvasSoft  -- we only need the part we're going to resize
    //x,y -- upper-left, width & height
    ctx2.drawImage(image,
      cropOriginX, cropOriginY, imgWidth, imgHeight, //source 
      0, 0, canvasSoft.width, canvasSoft.height //destination
    );
    
    //      sharpen(ctx2, canvasSoft.width, canvasSoft.height, .8, true);
    //  document.querySelector('body').appendChild(canvasSoft);   //Testing -- let's see what we have
    var img2 = ctx2.getImageData(0, 0, canvasSoft.width, canvasSoft.height);
    ctx2.putImageData(img2, 0, 0);
    ctx2.filter = "none"; //turn off blur - may not need

    if (SCALEUP_DEBUG_LOGGING) {
      document.body.appendChild(document.createTextNode("canvasSoft (controlnet): "));
      document.body.appendChild(canvasSoft); //DEBUG
      document.body.appendChild(document.createElement("br"));
    }

    // Pre-upscale the control image to the generation resolution so the backend does not need
    // to resize it internally.  A backend resize may use a different algorithm / convention than
    // our Lanczos upscale of init_image, which can introduce a sub-pixel positional shift.
    // By sending both images at the same target size we guarantee pixel-perfect alignment.
    const cnTargetW = newTaskRequest.reqBody.width;
    const cnTargetH = newTaskRequest.reqBody.height;
    let cnSourceCanvas = canvasSoft;
    if (cnTargetW !== canvasSoft.width || cnTargetH !== canvasSoft.height) {
      const canvasCnUp = document.createElement("canvas");
      canvasCnUp.width = cnTargetW;
      canvasCnUp.height = cnTargetH;
      const ctxCnUp = canvasCnUp.getContext("2d", { willReadFrequently: true, alpha: false });
      ctxCnUp.imageSmoothingEnabled = true;
      ctxCnUp.imageSmoothingQuality = 'high';
      ctxCnUp.drawImage(canvasSoft, 0, 0, cnTargetW, cnTargetH);
      cnSourceCanvas = canvasCnUp;
    }

    var newImage2 = new Image;
    //If not using the above controlnet resize block, simply use this line:  newImage2.src = canvasSoft.toDataURL('image/png');
    newImage2.src = cnSourceCanvas.toDataURL('image/png');
    newTaskRequest.reqBody.control_image = newImage2.src;

    //TODO: Only for SDXL, search for an appropriate model
    //let xlCnModel = "diffusers_xl_canny_full"; //default -- canny doesn't work that well
    // if (isXl)  {
    // if (inCnList("TTPLANET_Controlnet_Tile_realistic_v2_fp16")); 
    //document.getElementById('controlnet_model-model-list').getElementsByTagName("li"); -- can cycle through to find available models
    // }
    var controlnetType = ScaleUpSettings.controlnetType || "tile";

    //Not currently needed -- see below -- let reuseControlNet = ScaleUpSettings.reuseControlnet && newTaskRequest.reqBody.use_controlnet_model != null; /* check if model is null or undefined */



    //Ideally, would like to only accept certain controlnet selections as valid.  However, control_filter_to_apply is reset above.  Rearrange code if desired.
    // if reusing controlnet, and they've already been using lineart, keep existing model.
    //  && (newTaskRequest.reqBody.control_filter_to_apply?.includes('lineart') || newTaskRequest.reqBody.control_filter_to_apply?.includes('canny') || ...'tile'?    

    //if (!reuseControlNet) { //This would allow making reuseControlNet override the filter choice.
      if (controlnetType === "lineart_anime" || controlnetType === "lineart_realistic") {
        newTaskRequest.reqBody.control_filter_to_apply = controlnetType;
        if (isFlux) {
          newTaskRequest.reqBody.use_controlnet_model = findAvailableControlnetModel("flux_canny");
        } else if (isXl) {
          newTaskRequest.reqBody.use_controlnet_model = findAvailableControlnetModel("xl_canny");
        } else {
          newTaskRequest.reqBody.use_controlnet_model = findAvailableControlnetModel("sd15_canny");
        }
      }
      else { // controlnetType === "tile"
        //Tile controlnet doesn't use a filter.  control_filter_to_apply is generally deleted above, but it's possible for it to get here with it still defined.
        delete newTaskRequest.reqBody.control_filter_to_apply;
        //Flux can also use SDXL Tile.
        if (isXl || isFlux) {
          newTaskRequest.reqBody.use_controlnet_model = findAvailableControlnetModel((isFlux) ? "flux_tile" : "xl_tile");
        } else {
          newTaskRequest.reqBody.use_controlnet_model = findAvailableControlnetModel("sd15_tile");
        }
      }
    //}
    newTaskRequest.reqBody.control_alpha = 0.3;
    newTaskRequest.reqBody.prompt_strength = scaleupRound((scaleUpPreserve ? 0.3 : ((isXl || isFlux) ? 0.45 : 0.5)) - getPromptStrengthModifier(origRequest));
  }

  newTaskRequest.seed = newTaskRequest.reqBody.seed;
  //  newTaskRequest.reqBody.sampler_name = 'ddim'  //ensure img2img sampler change is properly reflected in log file
  newTaskRequest.batchCount = 1; // assume user only wants one at a time to evaluate, if selecting one out of a batch
  newTaskRequest.numOutputsTotal = 1; // "


  //If you have a lower-end graphics card, the below will automatically disable turbo mode for larger images.
  //Each person needs to test with different resolutions to find the limit of their card when using Balanced or modes other than 'low'.
  if (newTaskRequest.reqBody.width * newTaskRequest.reqBody.height > maxTurboResolution) { //put max normal resolution here
    //Disable anything that takes up VRAM here
    //newTaskRequest.reqBody.turbo = false;
    newTaskRequest.reqBody.vram_usage_level = 'low';
  }

  if (newTaskRequest.reqBody.width * newTaskRequest.reqBody.height > maxNoVaeTiling) {
    newTaskRequest.reqBody.enable_vae_tiling = true; //Force vae tiling on, if image is large
  }

  delete newTaskRequest.reqBody.use_upscale; //if previously used upscaler, we don't want to automatically do it again, particularly combined with the larger resolution

  newTaskRequest.reqBody.use_stable_diffusion_model = desiredModel;

  //Grab the prompt from the user-input area instead of the original image.
  //if requesting new prompt OR if original prompt was just "Loaded Image", from the load-image plugin (which shouldn't happen, but just in case), always use new prompt
  if (ScaleUpSettings.useChangedPrompt || newTaskRequest.reqBody.prompt=="Loaded Image") {
    newTaskRequest.reqBody.prompt = getPrompts()[0];  //getPrompts()[0] includes modifiers
    newTaskRequest.reqBody.negative_prompt = negativePromptField.value.trim();
    //The modifiers-at-front hook strips tags listed in these fields from the prompt; they must match the new prompt, not the original image.
    const uiBody = getCurrentUserRequest().reqBody;
    newTaskRequest.reqBody.active_tags = uiBody.active_tags;
    newTaskRequest.reqBody.inactive_tags = uiBody.inactive_tags;
    newTaskRequest.reqBody.original_prompt = uiBody.original_prompt;
  }

  //special case where you use Flux to do an initial generate, but want to use a smaller model for later generates
  if (ScaleUpSettings.useChangedModel) {

    //Use the user's new guidance first, but if it doesn't match Flux/SDXL's requirements, then change as needed, below.
    newTaskRequest.reqBody.guidance_scale = parseFloat(guidanceScaleField.value);
    newTaskRequest.reqBody.clip_skip = clipSkipField.checked;

    //If old model (from image) is flux and new desired model is not
    if (isModelFlux(desiredModelName(origRequest, true /* force using image prompt */)) && !isFlux /*calculated with UI prompt*/) {
      let guidance = parseFloat(guidanceScaleField.value); //$("#guidance_scale").val();


      //Change Guidance Scale of new image -- it's assumed that the flux run used <= 1.1
      //  If GuidanceScale in UI is still 1, change it to 6
      if (guidance <= 1.1) {
        newTaskRequest.reqBody.guidance_scale = 6;
      }
      else { //  If GuidanceScale in UI is >1.1, change it to the UI value
        newTaskRequest.reqBody.guidance_scale = guidance;
      }
    }

    // if switching to flux, force GS to 1
    else if (!isModelFlux(desiredModelName(origRequest, true /* force using image prompt */)) && isFlux /*calculated with UI prompt*/) {
      newTaskRequest.reqBody.guidance_scale = 1;

    }
    //Switch the sampler (and scheduler) at the same time, if switching to a new model.  Some Sampler/scheduler combinations don't work with Flux and vice-versa.
    newTaskRequest.reqBody.sampler_name = $("#sampler_name")[0].value;
    newTaskRequest.reqBody.scheduler_name = $("#scheduler_name")[0].value;

    /*
   // Update lora settings if any are selected
   const loraElements = document.querySelectorAll('#editor-settings [id^="lora_"] .model_name');
   const selectedLoras = [];
   
   loraElements.forEach(element => {
     if (element.dataset.path) {
       selectedLoras.push(element.dataset.path);
     }
   });
   
   // Update the lora setting in the request
   if (selectedLoras.length === 1 && selectedLoras[0] != '') {
     newTaskRequest.reqBody.use_lora_model = selectedLoras[0];
   } else if (selectedLoras.length > 1) {
     newTaskRequest.reqBody.use_lora_model = selectedLoras;
   } else {
     delete newTaskRequest.reqBody.use_lora_model;
   }
   
   //also need to update lora_alpha the same way
   const loraElementWeights = document.querySelectorAll('#editor-settings [id^="lora_"] .model_name');
   const selectedLoraWeights = [];
   
   loraElementWeights.forEach(element => {
     if (element.dataset.path) {
       selectedLoraWeights.push(element.dataset.path);
     }
   });
   
   // Update the lora setting in the request
   if (selectedLoraWeights.length === 1 && selectedLoraWeights[0] != '') {
     newTaskRequest.reqBody.lora_alpha = selectedLoraWeights[0];
   } else if (selectedLoraWeights.length > 1) {
     newTaskRequest.reqBody.lora_alpha = selectedLoraWeights;
   } else {
     delete newTaskRequest.reqBody.lora_alpha;
   }
     */

    if ($('#lora_model')[0].dataset.path != undefined && $('#lora_model')[0].dataset.path != '') {
      const loras = JSON.parse($('#lora_model')[0].dataset.path);
      const selectedLoras = loras.modelNames;
      const selectedLoraWeights = loras.modelWeights;

      // Update the lora setting in the request
      if (selectedLoras.length === 1 && selectedLoras[0] != '') {
        newTaskRequest.reqBody.use_lora_model = selectedLoras[0];
      } else if (selectedLoras.length > 1) {
        newTaskRequest.reqBody.use_lora_model = selectedLoras;
      } else {
        delete newTaskRequest.reqBody.use_lora_model;
      }
      // Update the lora weight setting in the request
      if (selectedLoraWeights.length === 1 && selectedLoraWeights[0] != '') {
        newTaskRequest.reqBody.lora_alpha = selectedLoraWeights[0];
      } else if (selectedLoraWeights.length > 1) {
        newTaskRequest.reqBody.lora_alpha = selectedLoraWeights;
      } else {
        delete newTaskRequest.reqBody.lora_alpha;
      }
    }
  }


  //Beta makes stronger changes, so reduce the prompt_strength to compensate
  if (newTaskRequest.reqBody.scheduler_name == 'beta') {
    newTaskRequest.reqBody.prompt_strength = scaleupRound(newTaskRequest.reqBody.prompt_strength - .04);
    //for features that require merging and blending together, need to lessen beta's effect even more
    //needs further work and testing:
    //newTaskRequest.reqBody.prompt_strength = scaleupRound(newTaskRequest.reqBody.prompt_strength - (newTaskRequest.reqBody._scaleup_region?.08:(newTaskRequest.reqBody.scaleUpSplit)?.06:.04));
  }

  delete newTaskRequest.reqBody.mask;

  //resize the image before scaling back up, to maximize detail
  if (ScaleUpSettings.resizeImage) {
    // if (newTaskRequest.reqBody._debug_quadrant) {
    //   console.log(`[SPLIT DEBUG] processTaskRequest for ${newTaskRequest.reqBody._debug_quadrant} - about to resize`);
    //   console.log(`[SPLIT DEBUG] image parameter: naturalWidth=${image.naturalWidth}, naturalHeight=${image.naturalHeight}`);
    //   console.log(`[SPLIT DEBUG] image.src length: ${image.src.length}, first 100: ${image.src.substring(0, 100)}`);
    // }
    
    //create working canvas
    let canvas = document.createElement("canvas");
    canvas.width = newTaskRequest.reqBody.width; //Math.round(imgWidth * 1.25);
    canvas.height = newTaskRequest.reqBody.height; //Math.round(imgHeight * 1.25);

    let ctx = canvas.getContext("2d", {
      willReadFrequently: true,
      alpha: false // Firefox optimization
    });

    ctx.filter = "none";  //just in case

    // Create a source canvas from the cropped region if needed
    let sourceCanvas = image;
    if (cropOriginX !== 0 || cropOriginY !== 0 || imgWidth !== image.naturalWidth || imgHeight !== image.naturalHeight) {
      // Need to extract just the crop region
      const cropCanvas = document.createElement("canvas");
      cropCanvas.width = imgWidth;
      cropCanvas.height = imgHeight;
      const cropCtx = cropCanvas.getContext("2d", { willReadFrequently: true, alpha: false });
      cropCtx.drawImage(image, cropOriginX, cropOriginY, imgWidth, imgHeight, 0, 0, imgWidth, imgHeight);
      sourceCanvas = cropCanvas;
    }

    //    const resultImageData = await lanczosResizeAsync(sourceCanvas, canvas, newTaskRequest.reqBody.width, newTaskRequest.reqBody.height);
    //    ctx.putImageData(resultImageData, 0, 0);

    // Use the browser's own drawImage for the upscale.
    // Lanczos uses (x+0.5)*ratio to map dest pixels to source positions, which shifts the
    // content ~0.5 source pixels toward the origin.  That shift rides through SD's generation
    // and survives the downscale-back in mergeGeneratedPatchBack, producing the visible
    // upper-left offset.  Using drawImage here (same as the downscale in mergeGeneratedPatchBack)
    // ensures both operations share the identical browser sampling convention, so any
    // sub-pixel offset is applied equally and cancels in the round-trip.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);

    // Sharpen after upscaling to recover the softness introduced by the browser's bilinear/bicubic
    // resampler.  Without this, SD receives a blurry input and its output retains that softness.
    // Use a lighter touch for Flux and high-res to avoid amplifying noise.
    const totalPixels = canvas.width * canvas.height;
    const highRes = totalPixels > 2000000;
    const sharpenAmount = (isFlux || highRes) ? 0.3 : 0.45;

    sharpen(ctx, canvas.width, canvas.height, sharpenAmount);

    // Firefox-compatible image data handling
    var img = ctx.getImageData(0, 0, canvas.width, canvas.height);

    // Create a copy to avoid Firefox issues with direct modification
    var imgCopy = ctx.createImageData(img.width, img.height);
    imgCopy.data.set(img.data);

    // Apply minimal contrast adjustment - reduced for Flux models and high resolutions
    // to prevent amplification of any residual patterns
    const contrastToUse = (isFlux || highRes) ? (isKlein ? 0.5 : 0.6) : contrastAmount;
    imgCopy = contrastImage(imgCopy, contrastToUse);
    ctx.putImageData(imgCopy, 0, 0);

    if (SCALEUP_DEBUG_LOGGING) {
      document.body.appendChild(document.createTextNode("resized canvas: "));
      document.body.appendChild(canvas); //DEBUG
      document.body.appendChild(document.createElement("br"));
    }

    var newImage = new Image;

    // Firefox compatibility: ensure canvas is properly flushed before toDataURL
    try {
      newImage.src = canvas.toDataURL('image/png');
    } catch (error) {
      console.warn('Firefox: toDataURL failed, trying alternative method:', error);
      // Alternative method for Firefox
      newImage.src = canvas.toDataURL('image/jpeg', 0.95);
    }

    newTaskRequest.reqBody.init_image = newImage.src;
  }
}

//________________________________________________________________________________________________________________________________________

// --- IMAGE HISTORY TRACKING: Store previous versions of images for undo/rewind functionality ---
// Map to associate image history with image data hash
// Using hash of base64 data as key allows history to persist across DOM element changes
const imageHistoryMap = new Map();
const imageRedoMap = new Map();

/**
 * Generate a simple hash of the base64 image data
 * @param {string} dataUrl - The data URL string
 * @returns {string} Hash of the data
 */
/*
function hashImageData(dataUrl) {
  let hash = 0;
  if (dataUrl.length === 0) return hash.toString();
  
  // Use only the data portion (skip the data:image/png;base64, prefix)
  const dataOnly = dataUrl.split(',')[1] || dataUrl;
  
  for (let i = 0; i < dataOnly.length; i++) {
    const char = dataOnly.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  
  return Math.abs(hash).toString(16);
}
  */

/**
 * Get the history stack for an image. Creates one if it doesn't exist.
 * @param {HTMLImageElement} image - The image element
 * @returns {Array} Array of previous image data URIs
 */
function getImageHistory(image) {
  // Navigate up to find the image task container
  let container = image.parentNode;
  while (container && !container.id.includes('imageTaskContainer')) {
    container = container.parentNode;
  }
  //  const key = image.parentNode.parentNode.parentNode.parentNode.parentNode.parentNode.id.valueOf();
  const key = container.id.valueOf(); //Unique ID of the containing div for this image.

  if (!imageHistoryMap.has(key)) {
    imageHistoryMap.set(key, []);
  }
  return imageHistoryMap.get(key);
}

/**
 * Get the redo stack for an image. Creates one if it doesn't exist.
 * @param {HTMLImageElement} image - The image element
 * @returns {Array} Array of redo image data URIs
 */
function getImageRedoHistory(image) {
  let container = image.parentNode;
  while (container && !container.id.includes('imageTaskContainer')) {
    container = container.parentNode;
  }
  const key = container.id.valueOf();
  if (!imageRedoMap.has(key)) {
    imageRedoMap.set(key, []);
  }
  return imageRedoMap.get(key);
}

/**
 * Save current image to history buffer
 * @param {HTMLImageElement} image - The image element to save
 */
function saveImageToHistory(image) {
  const history = getImageHistory(image);
  // Limit history to last 5 versions to avoid memory issues
  if (history.length >= 5) {
    history.shift(); // Remove oldest
  }
  // Save the current image data
  history.push(image.src);
  scaleupLog(`[ImageHistory] Saved image version. History length: ${history.length}`);

  // Clear redo stack — a new region enhancer run resets redo
  const redoHistory = getImageRedoHistory(image);
  redoHistory.length = 0;
  scaleupLog(`[ImageHistory] Redo stack cleared`);

  // Refresh the undo button to make it visible now that history exists
  refreshUndoButtonState(image);
}

/**
 * Revert image to previous version from history
 * @param {HTMLImageElement} image - The image element to revert
 * @returns {boolean} True if undo was successful, false if no history available
 */
function undoImageChange(image) {
  const history = getImageHistory(image);
  
  if (history.length === 0) {
    scaleupLog(`[ImageHistory] No undo history available for this image`);
    return false;
  }
  
  // Save current state to redo stack before undoing
  getImageRedoHistory(image).push(image.src);

  // Get the previous version
  const previousSrc = history.pop();
  image.src = previousSrc;
  
//  // Update history map to use new image hash after change
//  const newHash = hashImageData(previousSrc);
  let container = image.parentNode;
  while (container && !container.id.includes('imageTaskContainer')) {
    container = container.parentNode;
  }
  const key = container.id.valueOf(); //Unique ID of the containing div for this image.

  if (!imageHistoryMap.has(key)) {
    imageHistoryMap.set(key, []);
  }

  // If all changes have been undone, clear the pending save indicator
  if (history.length === 0) {
    clearPendingRegionSave(image);
  }

  refreshUndoButtonState(image);
  
  scaleupLog(`[ImageHistory] Reverted to previous version. Remaining history: ${history.length}`);
  return true;
}

/**
 * Check if undo is available for an image
 * @param {HTMLImageElement} image - The image element
 * @returns {boolean} True if history is available
 */
function hasImageHistory(image) {
  const history = getImageHistory(image);
  return history.length > 0;
}

/**
 * Re-apply a previously undone change
 * @param {HTMLImageElement} image - The image element
 * @returns {boolean} True if redo was successful, false if no redo history available
 */
function redoImageChange(image) {
  const redoHistory = getImageRedoHistory(image);
  if (redoHistory.length === 0) {
    scaleupLog(`[ImageHistory] No redo history available for this image`);
    return false;
  }
  // Save current state back to undo stack before redoing
  getImageHistory(image).push(image.src);
  image.src = redoHistory.pop();
  // Restore the pending save indicator — this image has Region Enhancer changes again
  setPendingRegionSave(image);
  refreshUndoButtonState(image);
  scaleupLog(`[ImageHistory] Redid change. Remaining redo history: ${redoHistory.length}`);
  return true;
}

/**
 * Check if redo is available for an image
 * @param {HTMLImageElement} image - The image element
 * @returns {boolean} True if redo history is available
 */
function hasImageRedoHistory(image) {
  return getImageRedoHistory(image).length > 0;
}

/**
 * Refresh the undo button visibility for a specific image
 * Finds the undo button in the Region Enhancer section and shows/hides it based on history availability
 * Uses DOM removal/insertion to avoid conflicts with hover CSS
 * @param {HTMLImageElement} image - The image element
 */
function refreshUndoButtonState(image) {
  if (!image) return;

  // Navigate up to find the imgItemInfo container where buttons are located
  let container = image.parentNode;
  while (container && !container.classList.contains('imgItemInfo')) {
    container = container.parentNode;
    if (container && container.classList && container.classList.contains('imageTaskContainer')) {
      // Found the task container, look for imgItemInfo within it
      container = container.querySelector('.imgItemInfo');
      break;
    }
  }
  
  if (!container) return;
  
  const hasHistory = hasImageHistory(image);
  
  // First, find the region enhancer button group (the div containing the expand-arrows button)
  const allButtons = container.querySelectorAll('button.tasksBtns');
  let regionEnhancerButton = null;
  let regionEnhancerDiv = null;
  
  for (let btn of allButtons) {
    if (btn.querySelector('.fa-expand-arrows-alt')) {
      regionEnhancerButton = btn;
      regionEnhancerDiv = btn.parentNode;
      break;
    }
  }
  
  if (!regionEnhancerDiv) {
    scaleupLog(`[UndoButton] Could not find Region Enhancer button group`);
    return;
  }
  
  // Now look for the undo button specifically in the Region Enhancer div
  const buttonsInDiv = regionEnhancerDiv.querySelectorAll('button.tasksBtns');
  let undoButton = null;
  for (let btn of buttonsInDiv) {
    if (btn.querySelector('.fa-undo')) {
      undoButton = btn;
      break;
    }
  }

  if (undoButton) {
    if (!hasHistory) {
      // Remove from DOM completely to avoid hover conflicts
      undoButton.remove();
      undoButton = null;
      scaleupLog(`[UndoButton] Removed button (no history)`);
    } else {
      scaleupLog(`[UndoButton] Button already exists with history`);
    }
  } else if (hasHistory) {
    // Button doesn't exist but we have history - need to create it
    if (regionEnhancerButton) {
      // Create new button from scratch
      const newButton = document.createElement('button');
      newButton.classList.add('tasksBtns');
      newButton.innerHTML = '<span class="re-btn-tip-wrap"><i class="fa-solid fa-undo"></i><span class="re-btn-tip">Undo Last Change</span></span>';
      newButton.addEventListener('click', function(event) {
        const req = getRequestFromImage(image);
        onUndoImageChange(req, image);
      });
      // Insert after region enhancer button (they're in the same button group)
      regionEnhancerDiv.insertBefore(newButton, regionEnhancerButton.nextSibling);
      undoButton = newButton;
      scaleupLog(`[UndoButton] Created new button after Region Enhancer`);
    }
  }

  // Manage the Review (hold-to-compare) button — shows original while held
  let reviewButton = null;
  for (let btn of regionEnhancerDiv.querySelectorAll('button.tasksBtns')) {
    if (btn.querySelector('.fa-eye')) {
      reviewButton = btn;
      break;
    }
  }

  if (reviewButton) {
    if (!hasHistory) {
      reviewButton.remove();
      scaleupLog(`[ReviewButton] Removed button (no history)`);
    } else {
      scaleupLog(`[ReviewButton] Button already exists with history`);
    }
  } else if (hasHistory) {
    const newReviewBtn = document.createElement('button');
    newReviewBtn.classList.add('tasksBtns');
    newReviewBtn.innerHTML = '<span class="re-btn-tip-wrap"><i class="fa-solid fa-eye"></i><span class="re-btn-tip">Hold to compare with original</span></span>';

    let savedCurrentSrc = null;

    newReviewBtn.addEventListener('pointerdown', function(e) {
      const hist = getImageHistory(image);
      if (hist.length === 0) return;
      savedCurrentSrc = image.src;
      image.src = hist[0];  // show the original (oldest saved) version
      newReviewBtn.setPointerCapture(e.pointerId);
    });

    const restoreImage = function() {
      if (savedCurrentSrc !== null) {
        image.src = savedCurrentSrc;
        savedCurrentSrc = null;
      }
    };

    newReviewBtn.addEventListener('pointerup', restoreImage);
    newReviewBtn.addEventListener('pointercancel', restoreImage);

    // Insert after the undo button, or after the expand-arrows button if undo is absent
    const insertAfter = undoButton || regionEnhancerButton;
    regionEnhancerDiv.insertBefore(newReviewBtn, insertAfter.nextSibling);
    reviewButton = newReviewBtn;
    scaleupLog(`[ReviewButton] Created new button`);
  }

  // Manage the Redo button
  const hasRedo = hasImageRedoHistory(image);
  let redoButton = null;
  for (let btn of regionEnhancerDiv.querySelectorAll('button.tasksBtns')) {
    if (btn.querySelector('.fa-redo')) {
      redoButton = btn;
      break;
    }
  }

  if (redoButton) {
    if (!hasRedo) {
      redoButton.remove();
      scaleupLog(`[RedoButton] Removed button (no redo history)`);
    } else {
      scaleupLog(`[RedoButton] Button already exists with redo history`);
    }
  } else if (hasRedo) {
    const newRedoBtn = document.createElement('button');
    newRedoBtn.classList.add('tasksBtns');
    newRedoBtn.innerHTML = '<span class="re-btn-tip-wrap"><i class="fa-solid fa-redo"></i><span class="re-btn-tip">Redo Last Undone Change</span></span>';
    newRedoBtn.addEventListener('click', function(event) {
      const req = getRequestFromImage(image);
      onRedoImageChange(req, image);
    });
    // Insert after review button, or after undo button, or after expand-arrows
    const insertAfterRedo = reviewButton || undoButton || regionEnhancerButton;
    regionEnhancerDiv.insertBefore(newRedoBtn, insertAfterRedo.nextSibling);
    scaleupLog(`[RedoButton] Created new button`);
  }
}


// Helper to extract request object from image (approximate reconstruction)
function getRequestFromImage(image) {
  const container = image.closest('[id^="imageTaskContainer-"]');
  if (!container) return {};
  
  // Try to extract what we can from the DOM
  const seedElem = container.querySelector('.seed-value');
  const seed = seedElem ? seedElem.textContent : null;
  
  return {
    seed: seed,
    width: image.naturalWidth,
    height: image.naturalHeight
  };
}

//________________________________________________________________________________________________________________________________________

// --- REGION UPSCALE: capture 512x512 region, submit to scale-up, merge back with feathered edges ---
// Click handler registration (adds a single-button array so it appears alongside other image buttons)
const regLabel = 'Region Enhancer';  //base label prefix
PLUGINS['IMAGE_INFO_BUTTONS'].push([
  { html: '<span class="region-label" data-region-enhancer-label="1" style="background-color:transparent;background: rgba(0,0,0,0.5)">'
    +'<span class="region-tooltiptext"></span>'
    +regLabel+':</span>', type: 'label'},
  { html: '<span class="re-btn-tip-wrap"><i class="fa-solid fa-expand-arrows-alt"></i><span class="re-btn-tip">Enhance Region</span></span>', on_click: onScaleUpRegionClick, filter: onScaleUpRegionFilter },
  { html: '<span class="re-btn-tip-wrap"><i class="fa-solid fa-face-smile"></i><span class="re-btn-tip">Enhance Face</span></span>', on_click: onScaleUpRegionFaceClick, filter: onScaleUpRegionFilter },
  { html: '<span class="re-btn-tip-wrap"><i class="fa-solid fa-hand"></i><span class="re-btn-tip">Enhance Hand</span></span>', on_click: onScaleUpRegionHandClick, filter: onScaleUpRegionFilter },
  { html: '<span class="re-btn-tip-wrap"><i class="fa-solid fa-undo"></i><span class="re-btn-tip">Undo Last Change</span></span>', on_click: onUndoImageChange, filter: onUndoImageFilter },
  { html: '<span class="re-btn-tip-wrap"><i class="fa-solid fa-redo"></i><span class="re-btn-tip">Redo Last Undone Change</span></span>', on_click: onRedoImageChange, filter: onRedoImageFilter }
])

// Store region selection state
let regionSelectionState = {
  active: false,
  image: null,
  origRequest: null,
  imgW: 0,
  imgH: 0,
  CROP_SIZE: 512,
  overlay: null,
  rect: null,
  enhancementType: null  // 'face', 'hand', or null for general enhancement
};

/**
 * Start region selection mode with optional enhancement type.
 * @param {Object} origRequest - The original request object
 * @param {HTMLImageElement} image - The image element
 * @param {string|null} enhancementType - 'face', 'hand', or null for general enhancement
 */
function startRegionSelection(origRequest, image, enhancementType = null) {
  try {
    // Clean up any previous selection state first
    cleanupSelectionOverlay();
    
    const container = image.closest('[id^="imageTaskContainer-"]');
    
    const imgW = image.naturalWidth || origRequest.width;
    const imgH = image.naturalHeight || origRequest.height;

    const modeText = enhancementType ? `${enhancementType.toUpperCase()} enhancement` : '';
    scaleupLog(`[ScaleUpRegion] Entering ${modeText} selection mode, image size: ${imgW}x${imgH}`);

    // Set up selection state (fresh for each click)
    regionSelectionState.active = true;
    regionSelectionState.image = image;
    regionSelectionState.origRequest = origRequest;
    regionSelectionState.imgW = imgW;
    regionSelectionState.imgH = imgH;
    regionSelectionState.containerId = container?.id || null;
    regionSelectionState.enhancementType = enhancementType;

    // Create overlay for selection UI
    createSelectionOverlay(image, enhancementType);
  } catch (err) {
    scaleupError(`startRegionSelection failed (${enhancementType || 'general'})`, err);
  }
}

/**
 * Start region selection mode. User clicks to select center point.
 */
function onScaleUpRegionClick(origRequest, image) {
  startRegionSelection(origRequest, image, null);
}

/**
 * Start region selection mode for face enhancement.
 */
function onScaleUpRegionFaceClick(origRequest, image) {
  startRegionSelection(origRequest, image, 'face');
}

/**
 * Start region selection mode for hand enhancement.
 */
function onScaleUpRegionHandClick(origRequest, image) {
  startRegionSelection(origRequest, image, 'hand');
}

/**
 * Create an interactive overlay for selecting the region
 */
function createSelectionOverlay(imageEl, enhancementType = null) {
  // Find the imgContainer parent div
  const imgContainer = imageEl.closest('.imgContainer');
  if (!imgContainer) {
    scaleupError('[ScaleUpRegion] Could not find imgContainer parent');
    return;
  }

  // Create overlay div that covers the image container
  const overlay = document.createElement('div');
  overlay.id = 'scaleup-region-overlay';
  overlay.style.cssText = `
    position: absolute;
    cursor: crosshair;
    z-index: 10000;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
  `;

  // Create SVG for drawing the rectangle
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.style.cssText = `
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    width: 100%;
    height: 100%;
  `;

  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('fill', 'none');
  rect.setAttribute('stroke', '#00ff00');
  rect.setAttribute('stroke-width', '2');
  rect.setAttribute('display', 'none');
  svg.appendChild(rect);

  // Resolution label drawn inside the selection rectangle
  const sizeLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  sizeLabel.setAttribute('fill', '#00ff00');
  sizeLabel.setAttribute('opacity', '0.5');
  sizeLabel.setAttribute('font-family', 'monospace');
  sizeLabel.setAttribute('font-size', '13');
  sizeLabel.setAttribute('text-anchor', 'middle');
  sizeLabel.setAttribute('dominant-baseline', 'middle');
  sizeLabel.setAttribute('display', 'none');
  sizeLabel.setAttribute('pointer-events', 'none');
  svg.appendChild(sizeLabel);

  regionSelectionState.sizeLabel = sizeLabel;

  // Create instruction text with enhancement type indication
  const instruction = document.createElement('div');
  instruction.id = 'scaleup-region-instruction';
  let instructionText = 'Click to select region center point | Scroll wheel to adjust size (Press Escape to cancel)';
  if (enhancementType === 'face') {
    instructionText = 'FACE Enhancement - ' + instructionText;
  } else if (enhancementType === 'hand') {
    instructionText = 'HAND Enhancement - ' + instructionText;
  }
  instruction.textContent = instructionText;
  instruction.style.cssText = `
    position: fixed;
    top: 20px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(0, 0, 0, 0.7);
    color: #00ff00;
    padding: 10px 20px;
    border-radius: 4px;
    font-family: monospace;
    z-index: 10001;
    pointer-events: none;
  `;

  overlay.appendChild(svg);
  imgContainer.appendChild(overlay);
  document.body.appendChild(instruction);

  regionSelectionState.overlay = overlay;
  regionSelectionState.rect = rect;
  regionSelectionState.instruction = instruction;
  regionSelectionState.imgContainer = imgContainer;

  // Get container bounds for coordinate calculations
  const containerBounds = imgContainer.getBoundingClientRect();

  // Track mouse movement to show selection rectangle
  function onMouseMove(e) {
    const containerBounds = imgContainer.getBoundingClientRect();
    const x = e.clientX - containerBounds.left;
    const y = e.clientY - containerBounds.top;

    // Store last mouse position for wheel events
    regionSelectionState.lastMouseX = e.clientX;
    regionSelectionState.lastMouseY = e.clientY;

    // Scale screen coordinates to image coordinates
    const scaleX = regionSelectionState.imgW / containerBounds.width;
    const scaleY = regionSelectionState.imgH / containerBounds.height;
    const imgX = x * scaleX;
    const imgY = y * scaleY;

    // Calculate crop dimensions
    const cropW = Math.min(regionSelectionState.CROP_SIZE, regionSelectionState.imgW);
    const cropH = Math.min(regionSelectionState.CROP_SIZE, regionSelectionState.imgH);

    // Calculate region bounds (clamp to image boundaries)
    // Math.round matches the integer snapping used in processRegionAtPoint so the
    // visual box is always aligned with the actual crop that will be taken.
    const left = Math.round(Math.max(0, Math.min(imgX - cropW / 2, regionSelectionState.imgW - cropW)));
    const top  = Math.round(Math.max(0, Math.min(imgY - cropH / 2, regionSelectionState.imgH - cropH)));

    // Draw rectangle on overlay (convert back to screen coordinates)
    const rectLeft = (left / scaleX);
    const rectTop = (top / scaleY);
    const rectWidth = (cropW / scaleX);
    const rectHeight = (cropH / scaleY);

    rect.setAttribute('x', rectLeft);
    rect.setAttribute('y', rectTop);
    rect.setAttribute('width', rectWidth);
    rect.setAttribute('height', rectHeight);
    rect.setAttribute('display', 'block');

    // Update resolution label inside the box — lower-right corner with padding
    const sizeLabel = regionSelectionState.sizeLabel;
    if (sizeLabel) {
      const fontSize = 13;
      const pad = 4;
      sizeLabel.setAttribute('x', rectLeft + rectWidth - pad);
      sizeLabel.setAttribute('y', rectTop + rectHeight - fontSize / 2 - pad);
      sizeLabel.setAttribute('text-anchor', 'end');
      sizeLabel.setAttribute('dominant-baseline', 'auto');
      sizeLabel.textContent = `${cropW}x${cropH}`;
      sizeLabel.setAttribute('display', 'block');
    }
  }

  function onClick(e) {
    const containerBounds = imgContainer.getBoundingClientRect();
    const x = e.clientX - containerBounds.left;
    const y = e.clientY - containerBounds.top;

    // Scale screen coordinates to image coordinates
    const scaleX = regionSelectionState.imgW / containerBounds.width;
    const scaleY = regionSelectionState.imgH / containerBounds.height;
    const imgX = x * scaleX;
    const imgY = y * scaleY;

    scaleupLog(`[ScaleUpRegion] Selected center point: [${Math.round(imgX)}, ${Math.round(imgY)}]`);

    // Clean up overlay
    cleanupSelectionOverlay();

    // Process the selected region
    processRegionAtPoint(imgX, imgY);
  }

  // Handle escape to cancel
  function onKeyDown(e) {
    if (e.key === 'Escape') {
      scaleupLog(`[ScaleUpRegion] Selection cancelled`);
      cleanupSelectionOverlay();
    }
  }

  // Handle scroll wheel to adjust region size
  function onWheel(e) {
    e.preventDefault();
    
    const MIN_SIZE = 192;
    const maxSize = Math.floor(Math.max(Math.min(regionSelectionState.imgW, regionSelectionState.imgH) * 0.75,Math.min(regionSelectionState.imgW, regionSelectionState.imgH)));
    const step = 32; // Adjust in 32-pixel increments
    
    if (e.deltaY < 0) {
      // Scroll up - increase size
      regionSelectionState.CROP_SIZE = Math.min(maxSize, regionSelectionState.CROP_SIZE + step);
    } else {
      // Scroll down - decrease size
      regionSelectionState.CROP_SIZE = Math.max(MIN_SIZE, regionSelectionState.CROP_SIZE - step);
    }
    
    //scaleupLog(`[ScaleUpRegion] Region size adjusted to: ${regionSelectionState.CROP_SIZE}px`);
    
    // Redraw rectangle with new size by simulating the last mouse position
    const lastEvent = new MouseEvent('mousemove', {
      clientX: regionSelectionState.lastMouseX || e.clientX,
      clientY: regionSelectionState.lastMouseY || e.clientY
    });
    onMouseMove(lastEvent);
  }

  overlay.addEventListener('mousemove', onMouseMove);
  overlay.addEventListener('click', onClick);
  overlay.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('keydown', onKeyDown);

  regionSelectionState.onMouseMove = onMouseMove;
  regionSelectionState.onClick = onClick;
  regionSelectionState.onKeyDown = onKeyDown;
  regionSelectionState.onWheel = onWheel;
  regionSelectionState.lastMouseX = containerBounds.left + containerBounds.width / 2;
  regionSelectionState.lastMouseY = containerBounds.top + containerBounds.height / 2;
}

/**
 * Clean up the selection overlay
 */
function cleanupSelectionOverlay() {
  regionSelectionState.active = false;

  // Remove event listeners
  if (regionSelectionState.overlay && regionSelectionState.onMouseMove) {
    regionSelectionState.overlay.removeEventListener('mousemove', regionSelectionState.onMouseMove);
    regionSelectionState.overlay.removeEventListener('click', regionSelectionState.onClick);
    regionSelectionState.overlay.removeEventListener('wheel', regionSelectionState.onWheel);
  }
  if (regionSelectionState.onKeyDown) {
    document.removeEventListener('keydown', regionSelectionState.onKeyDown);
  }

  // Remove DOM elements
  if (regionSelectionState.overlay) {
    regionSelectionState.overlay.remove();
    regionSelectionState.overlay = null;
  }
  if (regionSelectionState.instruction) {
    regionSelectionState.instruction.remove();
    regionSelectionState.instruction = null;
  }

  regionSelectionState.rect = null;
  regionSelectionState.sizeLabel = null;
}

/**
 * Process the selected region at the given center point
 */
function processRegionAtPoint(centerX, centerY) {
  try {
    const CROP_SIZE = regionSelectionState.CROP_SIZE;
    const image = regionSelectionState.image;
    const origRequest = regionSelectionState.origRequest;
    const imgW = regionSelectionState.imgW;
    const imgH = regionSelectionState.imgH;
    const containerId = regionSelectionState.containerId;

    // Calculate crop dimensions
    const cropW = Math.min(CROP_SIZE, imgW);
    const cropH = Math.min(CROP_SIZE, imgH);

    // Calculate crop position (clamp to image boundaries)
    // Use integer coordinates for the crop extraction so that the pixel grid aligns exactly.
    // Float source coords cause the browser to interpolate, shifting content by a sub-pixel
    // amount that doesn't match the stored origin used during the merge paste-back.
    const left = Math.round(Math.max(0, Math.min(centerX - cropW / 2, imgW - cropW)));
    const top  = Math.round(Math.max(0, Math.min(centerY - cropH / 2, imgH - cropH)));

    scaleupLog(`[ScaleUpRegion] Processing region: [${left.toFixed(2)}, ${top.toFixed(2)}] size ${cropW}x${cropH}`);

    // create crop canvas
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = cropW;
    cropCanvas.height = cropH;
    const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
    cropCtx.drawImage(image, left, top, cropW, cropH, 0, 0, cropW, cropH);
    const cropDataUrl = cropCanvas.toDataURL('image/png');

    if (SCALEUP_DEBUG_LOGGING) {
      document.body.appendChild(document.createTextNode("cropCanvas: "));
      document.body.appendChild(cropCanvas); //DEBUG
      document.body.appendChild(document.createElement("br"));
    }
    // Build a minimal origRequest-like object to base the upscale on
    const fakeOrig = Object.assign({}, origRequest, {
      width: cropW,
      height: cropH
    });
    
    // Clear any previous region metadata from origRequest to avoid inheriting from previous crops
    delete fakeOrig._scaleup_region;
    delete fakeOrig._scaleup_origin;
    delete fakeOrig._scaleup_origin_container;
    delete fakeOrig._scaleup_origin_image_selector;

    // Prepare a new task request copying current user request and using the cropped image as init_image.
    let newTaskRequest = getCurrentUserRequest();
    // Use scalingIncreaseRegion to get stronger upscale; generate target dims with existing helpers
    // For small crops (< 384px), use 3x scaling to compensate for the reduced starting resolution
    const effectiveScaling = (cropW < 384 || cropH < 384) ? 2.5 : scalingIncreaseRegion;
    const targetWidth = scaleUp(cropW, cropH, effectiveScaling);
    const targetHeight = scaleUp(cropH, cropW, effectiveScaling);

    const seed = Math.floor(Math.random() * 100000000);

    scaleupLog(`[ScaleUpRegion] Target upscale size: ${targetWidth}x${targetHeight}, using seed: ${seed}`);

    // Modify prompt based on enhancement type
    const enhancementType = regionSelectionState.enhancementType;
    let modifiedPrompt = fakeOrig.prompt || '';
    
    if (enhancementType === 'face') {
      // Prepend face enhancement instructions while keeping original prompt for context
      modifiedPrompt = 'enhance and improve the face, fix facial features, correct face anatomy, detailed face, perfect face, ' + modifiedPrompt;
      scaleupLog(`[ScaleUpRegion] Using FACE enhancement prompt`);
    } else if (enhancementType === 'hand') {
      // Prepend hand enhancement instructions while keeping original prompt for context
      modifiedPrompt = 'enhance and improve the hand, fix hand anatomy, correct fingers, detailed hand, perfect hand, five fingers, ' + modifiedPrompt;
      scaleupLog(`[ScaleUpRegion] Using HAND enhancement prompt`);
    }

    newTaskRequest.reqBody = Object.assign({}, fakeOrig, {
      init_image: cropDataUrl,
      width: targetWidth,
      height: targetHeight,
      prompt: modifiedPrompt,
      prompt_strength: scaleupRound((scaleUpPreserve ? 0.15 : 0.33) - getPromptStrengthModifier(origRequest)),
      num_inference_steps: stepsToUse(origRequest.num_inference_steps, isModelFlux(desiredModelName(origRequest)), isModelTurbo(desiredModelName(origRequest), origRequest.use_lora_model), isModelXl(desiredModelName(origRequest))),
      num_outputs: 1,
      output_format: outputFormatField.value,
      use_vae_model: desiredVaeName(origRequest),
      use_text_encoder_model: desiredTextEncoderName(origRequest),
      use_stable_diffusion_model: desiredModelName(origRequest),
      seed: seed
    });

    //The lanczos filter can take a moment, so return access to the UI while it processes.
    setTimeout(async () => {
      try {
        // Pass crop dimensions and origin to processTaskRequest for controlnet image extraction
        // (init_image is already the cropped data, but controlnet needs the region coordinates from the original)
        await processTaskRequest(newTaskRequest, image, isModelFlux(desiredModelName(origRequest)), isModelXl(desiredModelName(origRequest)), desiredModelName(origRequest), origRequest, cropW, cropH, left, top);

      // if (!ScaleUpSettings.reuseControlnet)
      // {
      //   delete newTaskRequest.reqBody.use_controlnet_model;
      //   delete newTaskRequest.reqBody.control_filter_to_apply;
      //   delete newTaskRequest.reqBody.control_image;
      // }

      // metadata so we can find and merge later
      newTaskRequest.reqBody._scaleup_region = true;
      newTaskRequest.reqBody._scaleup_origin_container = containerId;
      newTaskRequest.reqBody._scaleup_origin = {
        left: left,
        top: top,
        w: cropW,
        h: cropH,
        imgW: imgW,
        imgH: imgH
      };
      // keep track of which original image element to replace (best-effort)
      newTaskRequest.reqBody._scaleup_origin_image_selector = containerId ? `#${containerId}` : null;

      // Reduce vram usage for large targets (re-using existing logic)
      if (newTaskRequest.reqBody.width * newTaskRequest.reqBody.height > maxTurboResolution) {
        newTaskRequest.reqBody.vram_usage_level = 'low';
      }
      if (newTaskRequest.reqBody.width * newTaskRequest.reqBody.height > maxNoVaeTiling) {
        newTaskRequest.reqBody.enable_vae_tiling = true;
      }

      // Doing img2img at larger sizes with a reference image will greatly increase the time to generate.
      delete newTaskRequest.reqBody.ref_images;  // Remove reference image; if model has changed, new model may not support it.

      // Save timestamp to match later
      const savedRegionTimestamp = parseInt(Date.now());
      scaleupLog(`[ScaleUpRegion] Time of submission: ${savedRegionTimestamp}`);

      // submit task
      scaleupLog(`[ScaleUpRegion] Submitting task to server`);
      createTask(newTaskRequest);

      // Mark this image as having a Region Enhancer operation in progress
      setProcessingRegionSave(image);

      // Poll for resulting image with matching seed, then merge back
      scaleupLog(`[ScaleUpRegion] Waiting for generated image...`);
      // Flux is slower, so we might as well have a longer timeout.  Also, slower machines may need more time.
      //isModelFlux(desiredModelName(origRequest))
      pollForGeneratedImage(savedRegionTimestamp, seed, 300000).then((generatedImgEl) => {
        if (!generatedImgEl) {
          scaleupWarn('Scale region: generated image not found for seed', seed);
          clearProcessingRegionSave(image);
          showNotification('Did not find generated image (timeout)', 'error');
          return;
        }
        scaleupLog(`[ScaleUpRegion] Generated image found, starting merge`);
        clearProcessingRegionSave(image);
        mergeGeneratedPatchBack(containerId, image, generatedImgEl, newTaskRequest.reqBody._scaleup_origin);
      }).catch((err) => {
        clearProcessingRegionSave(image);
        scaleupError('Scale region error:', err);
      });
      } catch (err) {
        clearProcessingRegionSave(image);
        scaleupError('Error in processTaskRequest or task submission:', err);
      }
    }, 5);


  } catch (err) {
    scaleupError('processRegionAtPoint failed', err);
  }
}

/**
 * Poll for an imageTaskContainer whose Timestamp equals the given regionTimestamp.
 * Resolves to the <img> element (full-size image) or null on timeout.
 */
function pollForGeneratedImage(regionTimestamp, seed, timeoutMs = 120000, intervalMs = 2000) {
  return new Promise((resolve) => {
    let deadline = Date.now() + timeoutMs;
    let lastLogTime = 0;
    let lastDeadlineExtensionTime = 0;
    let totalDeadlineExtensionTime = 0;

    const checker = () => {
      // find all containers created recently and check regionTimestamp child
      const containers = document.querySelectorAll('[id^="imageTaskContainer-"]');
      
      // Log periodically (every 5 seconds)
      const now = Date.now();
      if (now - lastLogTime > 5000) {
        scaleupLog(`[ScaleUpRegion] Polling for regionTimestamp ${regionTimestamp}... Found ${containers.length} containers`);
        lastLogTime = now;
      }
      
      for (const c of containers) {
        
        const timestamp = parseInt(c.id.split('-')[1]); //timestamp from container id

        //scaleupLog(`[ScaleUpRegion] Container timestamp ${timestamp} in container`, c.id);
        if (regionTimestamp - timestamp + 500 >= 0 && regionTimestamp - timestamp < 7000) { //allow 7 second window, with extra before as time is captured before submission
          //scaleupLog(`[ScaleUpRegion] Found matching timestamp ${regionTimestamp} in container`, c.id);
          
          // Check if task is still processing - extend deadline if so.
          // We just don't want to wait forever, in case something has failed.  If it sits too long in a non-working state, we give up.  However, this can occur if an extremely long
          // job is run just before queueing this up.  Probably could greatly extend if desired.

          const minutesToExtendWait = 4; //max total extra wait time

          const statusLabel = c.querySelector('.taskStatusLabel');
          if (statusLabel && statusLabel.style.display !== 'none') {
            // Task is still being processed, extend the deadline
            const statusText = statusLabel.textContent.trim();
            if (statusText && (statusText.includes('Processing') || statusText.includes('Enqueued') || statusText.includes('Waiting'))) {
              const extensionAmount = 20000; // extend by 20 seconds each time
              if (now - lastDeadlineExtensionTime > 15000 && totalDeadlineExtensionTime < minutesToExtendWait*60*1000) { // only extend every 15 seconds to avoid runaway deadlines, and max total extension of 4 minutes
                deadline = Math.max(deadline, now + extensionAmount);
                lastDeadlineExtensionTime = now;
                totalDeadlineExtensionTime += extensionAmount;
                //scaleupLog(`[ScaleUpRegion] Task still processing (${statusText}), extended deadline to ${(deadline - now) / 1000}s`);
              }
            }
          }
          
          // return last image (full-size) - look for actual rendered image
          const imgs = c.querySelectorAll('img');
          if (imgs.length === 0) {  //shouldn't occur, as there's always a preview image
            scaleupLog(`[ScaleUpRegion] Container has time match but no images yet, waiting...`);
            if (Date.now() <= deadline) {
              setTimeout(checker, intervalMs);
            } else {
              resolve(null);
            }
            return;
          }
          
          const img = imgs[imgs.length - 1];

          //scaleupLog(`[ScaleUpRegion] Img contains seed ${img.dataset.seed}`);

          //if it doesn't have data-seed, it is not loaded yet - go around again.  (Preview image shouldn't have matching seed.)
          //it is also possible that more than one section has a close-enough timestamp, so verify seed too.
          if (img.dataset.seed && parseInt(img.dataset.seed) === seed) {  //verify that we match exactly on seed
            scaleupLog(`[ScaleUpRegion] Found image with matching seed ${seed}, checking load status`);

            // Ensure it's actually loaded
            if (img.complete && img.naturalWidth !== 0) {
              scaleupLog(`[ScaleUpRegion] Image loaded successfully, resolving`);
              resolve(img);
              return;
            } else {
              // Wait for load
              img.onload = () => {
                scaleupLog(`[ScaleUpRegion] Image onload fired, resolving`);
                resolve(img);
              };
              img.onerror = () => {
                scaleupWarn(`[ScaleUpRegion] Image failed to load`);
                resolve(img); // resolve anyway, let merge handle it
              };
              return;
            }
          }
        }
      }
      
      if (Date.now() > deadline) {
        scaleupWarn(`[ScaleUpRegion] Timeout: did not find seed ${regionTimestamp} within ${timeoutMs + totalDeadlineExtensionTime}ms`);
        resolve(null);
      } else {
        setTimeout(checker, intervalMs);
      }
    };
    checker();
  });
}

// // Instead of drawing to workCanvas, then patchCanvas, then maskCanvas
// // Draw directly to the final output in ONE pass

// async function mergeGeneratedPatchBack(containerId, originalImageEl, generatedImageEl, origin) {
//   try {
//     await ensureImageLoaded(generatedImageEl);
//     await ensureImageLoaded(originalImageEl);

//     const origW = origin.imgW || originalImageEl.naturalWidth || originalImageEl.width;
//     const origH = origin.imgH || originalImageEl.naturalHeight || originalImageEl.height;

//     // SINGLE canvas for final result
//     const resultCanvas = document.createElement('canvas');
//     resultCanvas.width = origW;
//     resultCanvas.height = origH;
//     const ctx = resultCanvas.getContext('2d', { 
//       willReadFrequently: true, 
//       alpha: true,
//       desynchronized: true  // Performance hint
//     });

//     // Draw original base
//     ctx.drawImage(originalImageEl, 0, 0, origW, origH);

//     // Get feathering amount
//     const feather = Math.max(8, Math.min(24, Math.floor(Math.min(origin.w, origin.h) * 0.1)));

//     // Draw generated patch with feathering applied directly
//     // HIGH quality upscaling
//     ctx.imageSmoothingEnabled = true;
//     ctx.imageSmoothingQuality = 'high';
    
//     // Create clipping path for feathered edges instead of alpha mask
//     ctx.save();
//     ctx.beginPath();
//     // Rounded rectangle path for the region
//     roundRect(ctx, origin.left, origin.top, origin.w, origin.h, feather);
//     ctx.clip();
    
//     // Draw the enhanced patch
//     ctx.drawImage(
//       generatedImageEl, 
//       0, 0, generatedImageEl.naturalWidth, generatedImageEl.naturalHeight,
//       origin.left, origin.top, origin.w, origin.h
//     );
//     ctx.restore();

//     // Convert ONCE with maximum quality
//     resultCanvas.toBlob((blob) => {
//       const blobUrl = URL.createObjectURL(blob);
//       let targetImg = originalImageEl;
//       if (targetImg) {
//         saveImageToHistory(targetImg);
//         refreshUndoButtonState(targetImg);
//         targetImg.src = blobUrl;
//       }
//       showNotification(`Merged enhanced region successfully!`, 'success');
//     }, 'image/png', 1.0);

//   } catch (err) {
//     showNotification('Error attempting to merge', 'error');
//     scaleupError('mergeGeneratedPatchBack error', err);
//   }
// }

// // Helper for rounded rectangle path
// function roundRect(ctx, x, y, w, h, r) {
//   ctx.moveTo(x + r, y);
//   ctx.lineTo(x + w - r, y);
//   ctx.quadraticCurveTo(x + w, y, x + w, y + r);
//   ctx.lineTo(x + w, y + h - r);
//   ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
//   ctx.lineTo(x + r, y + h);
//   ctx.quadraticCurveTo(x, y + h, x, y + h - r);
//   ctx.lineTo(x, y + r);
//   ctx.quadraticCurveTo(x, y, x + r, y);
//   ctx.closePath();
// }

// Lanczos kernel function
function lanczosKernel(x, a) {
    if (x === 0) return 1;
    if (x < -a || x > a) return 0;
    const piX = Math.PI * x;
    return (a * Math.sin(piX) * Math.sin(piX / a)) / (piX * piX);
}

// Lanczos resize function
function lanczosResize(srcInput, resultCanvas, destWidth, destHeight, lobes = 3) {
    // Handle both canvas and img elements as input
    let srcCanvas;
    if (srcInput instanceof HTMLImageElement) {
        // Convert img element to canvas
        srcCanvas = document.createElement('canvas');
        srcCanvas.width = srcInput.naturalWidth || srcInput.width;
        srcCanvas.height = srcInput.naturalHeight || srcInput.height;
        const ctx = srcCanvas.getContext('2d');
        ctx.drawImage(srcInput, 0, 0);
    } else {
        srcCanvas = srcInput;
    }

    const srcCtx = srcCanvas.getContext('2d');
    const srcData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    const srcPixels = srcData.data;

    // Use the provided resultCanvas as destination
    if (!resultCanvas) throw new Error('lanczosResize: resultCanvas parameter is required');
    resultCanvas.width = destWidth;
    resultCanvas.height = destHeight;
    const destCtx = resultCanvas.getContext('2d');
    const destImage = destCtx.createImageData(destWidth, destHeight);
    const destPixels = destImage.data;

    const ratioX = srcCanvas.width / destWidth;
    const ratioY = srcCanvas.height / destHeight;
    // For upscaling (ratio < 1), use smaller range; for downscaling, use larger range
    const effectiveLobesX = ratioX < 1 ? Math.max(1, lobes / 2) : lobes;
    const effectiveLobesY = ratioY < 1 ? Math.max(1, lobes / 2) : lobes;
    const rangeX = Math.ceil(Math.max(ratioX, 1) * effectiveLobesX);
    const rangeY = Math.ceil(Math.max(ratioY, 1) * effectiveLobesY);

    for (let y = 0; y < destHeight; y++) {
        for (let x = 0; x < destWidth; x++) {
            let r = 0, g = 0, b = 0, a = 0, weightSum = 0;
            const centerX = (x + 0.5) * ratioX;
            const centerY = (y + 0.5) * ratioY;

            for (let yy = Math.floor(centerY) - rangeY; yy <= Math.floor(centerY) + rangeY; yy++) {
                for (let xx = Math.floor(centerX) - rangeX; xx <= Math.floor(centerX) + rangeX; xx++) {
                    if (xx >= 0 && xx < srcCanvas.width && yy >= 0 && yy < srcCanvas.height) {
                        const dx = Math.abs(centerX - xx);
                        const dy = Math.abs(centerY - yy);
                        const weight = lanczosKernel(dx / Math.max(ratioX, 1), effectiveLobesX) * lanczosKernel(dy / Math.max(ratioY, 1), effectiveLobesY);

                        const idx = (yy * srcCanvas.width + xx) * 4;
                        r += srcPixels[idx] * weight;
                        g += srcPixels[idx + 1] * weight;
                        b += srcPixels[idx + 2] * weight;
                        a += srcPixels[idx + 3] * weight;
                        weightSum += weight;
                    }
                }
            }

            const destIdx = (y * destWidth + x) * 4;
            destPixels[destIdx] = r / weightSum;
            destPixels[destIdx + 1] = g / weightSum;
            destPixels[destIdx + 2] = b / weightSum;
            destPixels[destIdx + 3] = a / weightSum;
        }
    }

    destCtx.putImageData(destImage, 0, 0);
}

/**
 * Merge the generated upscaled patch back into the original image element.
 * Strategy: Create a feathered alpha mask at the edges, then blend the upscaled patch
 * smoothly into the original image.
 */
async function mergeGeneratedPatchBack(containerId, originalImageEl, generatedImageEl, origin) {
  try {
    scaleupLog(`[ScaleUpRegion] Starting merge with origin:`, origin);
    
    // ensure images loaded
    await ensureImageLoaded(generatedImageEl);
    await ensureImageLoaded(originalImageEl);

    // Prepare canvases
    const origW = origin.imgW || originalImageEl.naturalWidth || originalImageEl.width;
    const origH = origin.imgH || originalImageEl.naturalHeight || originalImageEl.height;

    scaleupLog(`[ScaleUpRegion] Original image size: ${origW}x${origH}, crop region: [${origin.left},${origin.top}] ${origin.w}x${origin.h}`);
    scaleupLog(`[ScaleUpRegion] Generated image size: ${generatedImageEl.naturalWidth}x${generatedImageEl.naturalHeight}`);

    // Create working canvas for the merged result
    const workCanvas = document.createElement('canvas');
    workCanvas.width = origW;
    workCanvas.height = origH;
    const wctx = workCanvas.getContext('2d', { willReadFrequently: true, alpha: true });

    // Draw original image as base — use 3-arg form to avoid any resampling/scaling
    wctx.drawImage(originalImageEl, 0, 0);

    // Create patch canvas with feathered alpha mask (downscale generated image to original crop size)
    const patchCanvas = document.createElement('canvas');
    patchCanvas.width = origin.w;
    patchCanvas.height = origin.h;
    const pctx = patchCanvas.getContext('2d', { willReadFrequently: true, alpha: true });
    
    // Disable image smoothing to preserve sharpness when downscaling
    //pctx.imageSmoothingEnabled = false;
    
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = 'high';

    // Draw downscaled generated image onto patch canvas using browser's built-in high-quality resampler.
    pctx.drawImage(generatedImageEl, 0, 0, origin.w, origin.h);

    // Sharpen after downscaling to recover fine detail from the SD output that the resampler softened.
    // Kept light so it doesn't introduce halos at the feather boundary.
    sharpen(pctx, patchCanvas.width, patchCanvas.height, 0.3);
    
    // Blend patch into work canvas using per-pixel alpha blending (similar to onCombineSplitClick)
    // This handles edges and corners smoothly without sharp transitions
    const feather = Math.max(8, Math.min(24, Math.floor(Math.min(origin.w, origin.h) * 0.1)));
    scaleupLog(`[ScaleUpRegion] Feathering with ${feather}px gradient`);

    wctx.globalCompositeOperation = 'source-over';
    wctx.imageSmoothingEnabled = false;

    // Draw the non-overlapping center part with full opacity
    const centerLeft = feather;
    const centerTop = feather;
    const centerW = origin.w - 2 * feather;
    const centerH = origin.h - 2 * feather;
    if (centerW > 0 && centerH > 0) {
      wctx.globalAlpha = 1;
      wctx.drawImage(patchCanvas, centerLeft, centerTop, centerW, centerH, 
                      origin.left + centerLeft, origin.top + centerTop, centerW, centerH);
    }

    // Blend top edge (excluding corners)
    if (feather > 0 && centerW > 0) {
      for (let y = 0; y < feather; y++) {
        const alpha = 1 - ((feather - y) / feather); // Fade from 0 at top to 1 inward
        wctx.globalAlpha = alpha;
        wctx.drawImage(patchCanvas, centerLeft, y, centerW, 1, 
                        origin.left + centerLeft, origin.top + y, centerW, 1);
      }
    }

    // Blend bottom edge (excluding corners)
    if (feather > 0 && centerW > 0) {
      for (let y = 0; y < feather; y++) {
        const alpha = (feather - y) / feather; // Fade from 1 inward to 0 at bottom
        wctx.globalAlpha = alpha;
        wctx.drawImage(patchCanvas, centerLeft, origin.h - feather + y, centerW, 1, 
                        origin.left + centerLeft, origin.top + origin.h - feather + y, centerW, 1);
      }
    }

    // Blend left edge (excluding corners)
    if (feather > 0 && centerH > 0) {
      for (let x = 0; x < feather; x++) {
        const alpha = 1-((feather - x) / feather); // Fade from 0 at left to 1 inward
        wctx.globalAlpha = alpha;
        wctx.drawImage(patchCanvas, x, centerTop, 1, centerH, 
                        origin.left + x, origin.top + centerTop, 1, centerH);
      }
    }

    // Blend right edge (excluding corners)
    if (feather > 0 && centerH > 0) {
      for (let x = 0; x < feather; x++) {
        const alpha = (feather - x) / feather; // Fade from 1 inward to 0 at right
        wctx.globalAlpha = alpha;
        wctx.drawImage(patchCanvas, origin.w - feather + x, centerTop, 1, centerH, 
                        origin.left + origin.w - feather + x, origin.top + centerTop, 1, centerH);
      }
    }

    // Blend corners with 2D alpha gradient
    // Top-left corner
    if (feather > 0) {
      for (let y = 0; y < feather; y++) {
        for (let x = 0; x < feather; x++) {
          const alphaY = 1-( (feather - y) / feather);
          const alphaX = 1-((feather - x) / feather);
          wctx.globalAlpha = Math.min(alphaX, alphaY);
          wctx.drawImage(patchCanvas, x, y, 1, 1, 
                          origin.left + x, origin.top + y, 1, 1);
        }
      }
    }

    // Top-right corner
    if (feather > 0) {
      for (let y = 0; y < feather; y++) {
        for (let x = 0; x < feather; x++) {
          const alphaY = 1-((feather - y) / feather);
          const alphaX = (feather - x) / feather;
          wctx.globalAlpha = Math.min(alphaX, alphaY);
          wctx.drawImage(patchCanvas, origin.w - feather + x, y, 1, 1, 
                          origin.left + origin.w - feather + x, origin.top + y, 1, 1);
        }
      }
    }

    // Bottom-left corner
    if (feather > 0) {
      for (let y = 0; y < feather; y++) {
        for (let x = 0; x < feather; x++) {
          const alphaY = (feather - y) / feather;
          const alphaX = 1-((feather - x) / feather);
          wctx.globalAlpha = Math.min(alphaX, alphaY);
          wctx.drawImage(patchCanvas, x, origin.h - feather + y, 1, 1, 
                          origin.left + x, origin.top + origin.h - feather + y, 1, 1);
        }
      }
    }

    // Bottom-right corner
    if (feather > 0) {
      for (let y = 0; y < feather; y++) {
        for (let x = 0; x < feather; x++) {
          const alphaY = (feather - y) / feather;
          const alphaX = (feather - x) / feather;
          wctx.globalAlpha = Math.min(alphaX, alphaY);
          wctx.drawImage(patchCanvas, origin.w - feather + x, origin.h - feather + y, 1, 1, 
                          origin.left + origin.w - feather + x, origin.top + origin.h - feather + y, 1, 1);
        }
      }
    }

    // Reset alpha and smoothing
    wctx.globalAlpha = 1;
    wctx.imageSmoothingEnabled = true;

    if (SCALEUP_DEBUG_LOGGING) {
      document.body.appendChild(document.createTextNode("patchCanvas: "));
      document.body.appendChild(patchCanvas); //DEBUG
      document.body.appendChild(document.createElement("br"));
    }

    // Replace displayed original image with merged result
    const mergedDataUrl = workCanvas.toDataURL('image/png');

    // find the correct image element in the container and replace; prefer the original element passed in
    let targetImg = originalImageEl;
    if (!targetImg && containerId) {
      const container = document.getElementById(containerId);
      if (container) {
        const imgs = container.querySelectorAll('img');
        if (imgs.length > 0) targetImg = imgs[imgs.length - 1];
      }
    }

    if (targetImg) {
      scaleupLog(`[ScaleUpRegion] Updating image element with merged result`);
      // Save current image to history before replacing it
      saveImageToHistory(targetImg);
      refreshUndoButtonState(targetImg);  // Refresh undo button visibility after saving history
      targetImg.src = mergedDataUrl;
      setPendingRegionSave(targetImg);  // Signal that this image has unsaved Region Enhancer changes
    } else {
      // fallback: open merged result in new tab
      scaleupLog(`[ScaleUpRegion] Could not find target image, downloading merged result`);
      const a = document.createElement('a');
      a.href = mergedDataUrl;
      a.download = 'merged-upscaled-region-' + Date.now() + '.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    showNotification(`Merged enhanced region successfully!`, 'success');

    scaleupLog(`[ScaleUpRegion] Merge complete`);
  } catch (err) {
    showNotification('Error attempting to merge', 'error');
    scaleupError('mergeGeneratedPatchBack error', err);
  }
}

// helper: ensure <img> is fully loaded (resolves immediately if already loaded)
function ensureImageLoaded(imgEl) {
  return new Promise((resolve) => {
    if (!imgEl) return resolve();
    if (imgEl.complete && imgEl.naturalWidth !== 0) return resolve();
    imgEl.onload = () => resolve();
    // safety timeout
    setTimeout(resolve, 10000);
  });
}

//________________________________________________________________________________________________________________________________________
// Show notification to user
    function showNotification(message, type = 'info') {
        // Create notification element
        const notification = document.createElement('div');
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 10px 15px;
            border-radius: 5px;
            color: white;
            font-weight: bold;
            z-index: 10000;
            max-width: 300px;
            word-wrap: break-word;
            animation: slideIn 0.3s ease-out;
            box-shadow: 0 2px 10px rgba(0,0,0,0.3);
        `;

        // Set background color based on type
        switch (type) {
            case 'success':
                notification.style.backgroundColor = '#4CAF50';
                break;
            case 'error':
                notification.style.backgroundColor = '#f44336';
                break;
            case 'warning':
                notification.style.backgroundColor = '#ff9800';
                break;
            default:
                notification.style.backgroundColor = '#2196F3';
        }

        // Add CSS animation if not already present
        if (!document.querySelector('#llm-notification-styles')) {
            const style = document.createElement('style');
            style.id = 'llm-notification-styles';
            style.textContent = `
                @keyframes slideIn {
                    from { transform: translateX(100%); opacity: 0; }
                    to { transform: translateX(0); opacity: 1; }
                }
            `;
            document.head.appendChild(style);
        }

        // Add to page
        document.body.appendChild(notification);

        // Remove after 5 seconds
        setTimeout(() => {
            if (notification.parentNode) {
                notification.parentNode.removeChild(notification);
            }
        }, 5000);
    }
//________________________________________________________________________________________________________________________________________

// ===== LOGGING CONTROL =====
// Set to true to enable detailed logging, false to disable
const SCALEUP_DEBUG_LOGGING = false;

/**
 * Helper function for consistent logging with easy on/off control
 * @param {...any} args - Arguments to pass to console.log
 */
function scaleupLog(...args) {
  if (SCALEUP_DEBUG_LOGGING) {
    console.log(...args);
  }
}

/**
 * Helper function for warnings (always logged regardless of debug setting)
 * @param {...any} args - Arguments to pass to console.warn
 */
function scaleupWarn(...args) {
  console.warn(...args);
}

/**
 * Helper function for errors (always logged regardless of debug setting)
 * @param {...any} args - Arguments to pass to console.error
 */
function scaleupError(...args) {
  console.error(...args);
}

// ===== PENDING REGION SAVE INDICATOR =====
// Tracks images that have had a Region Enhancer merge applied but not yet saved/acted-upon.
const pendingRegionSaveImages = new WeakSet();
// Tracks images currently being processed by the Region Enhancer (in-flight).
const processingRegionImages = new WeakSet();

function setPendingRegionSave(image) {
  if (!image) return;
  pendingRegionSaveImages.add(image);
  updateRegionSaveIndicator(image);
}

function clearPendingRegionSave(image) {
  if (!image) return;
  pendingRegionSaveImages.delete(image);
  updateRegionSaveIndicator(image);
}

function setProcessingRegionSave(image) {
  if (!image) return;
  processingRegionImages.add(image);
  updateRegionSaveIndicator(image);
}

function clearProcessingRegionSave(image) {
  if (!image) return;
  processingRegionImages.delete(image);
  updateRegionSaveIndicator(image);
}

function updateRegionSaveIndicator(image) {
  const container = image.closest('[id^="imageTaskContainer-"]');
  if (!container) return;
  const label = container.querySelector('[data-region-enhancer-label="1"]');
  if (!label) return;
  const isPending    = pendingRegionSaveImages.has(image);
  const isProcessing = processingRegionImages.has(image);
  const tooltip = label.querySelector('.region-tooltiptext');
  if (isProcessing && isPending) {
    // Was already orange (unsaved changes) — use yellow-orange to distinguish
    label.style.background = 'rgba(220, 194, 0, 0.75)';
    if (tooltip) tooltip.textContent = 'Region Enhancer processing — previous changes also pending save';
  } else if (isProcessing) {
    label.style.background = 'rgba(249, 249, 67, 0.75)';
    if (tooltip) tooltip.textContent = 'Region Enhancer processing…';
  } else if (isPending) {
    label.style.background = 'rgba(220, 120, 0, 0.75)';
    if (tooltip) tooltip.textContent = 'Region Enhancer changes not yet saved — download or use ScaleUp to save';
  } else {
    label.style.background = 'rgba(0, 0, 0, 0.5)';
    if (tooltip) tooltip.textContent = '';
  }
}

// Monkey-patch: clear per-image indicator when the image is downloaded
const _origOnDownloadImageClick = onDownloadImageClick;
onDownloadImageClick = function(req, img) {
  clearPendingRegionSave(img);
  return _origOnDownloadImageClick(req, img);
};

// Clear all warnings - may want to reserve for "Download Images"
// Monkey-patch: clear all indicators when Make Image is clicked
//  const _origMakeImage = makeImage;
//  makeImage = function () {
//    document.querySelectorAll('[id^="imageTaskContainer-"] img').forEach(img => clearPendingRegionSave(img));
//    return _origMakeImage();
//  };

//________________________________________________________________________________________________________________________________________

  //UI insertion adapted from Rabbit Hole plugin
  function setup() {
    //add new UI panel to left sidebar
    var outpaintSettings = document.createElement('div');
    outpaintSettings.id = 'scaleup-settings';
    outpaintSettings.classList.add('settings-box');
    outpaintSettings.classList.add('panel-box');
    let tempHTML =  
        `<h4 class="collapsible">Scale Up Settings
          <i id="reset-scaleup-settings" class="fa-solid fa-arrow-rotate-left section-button">
          <span class="simple-tooltip top-left">
          Reset Scale Up Settings
          </span>
          </i>
        </h4>
        <!-- internal CSS like this outside of the <head> is not standards-compliant, but seems to work -->
        <style>
          .simple-tooltip.top-right {
              top: 0px;
              right: 0px;
              transform: translate(calc(100% - 15%), calc(-100% + 15%));
          }
          :hover > .simple-tooltip.top-right {
              transform: translate(80%, -100%);
          }

          .simple-tooltip.bottom-right {
              bottom: 0px;
              right: 0px;
              transform: translate(calc(100% - 15%), calc(100% - 15%));
          }
          :hover > .simple-tooltip.bottom-right {
              transform: translate(80%, 100%);
          }

          .simple-tooltip.bottom-left {
              bottom: 0px;
              left: 0px;
              transform: translate(calc(-100% + 15%), calc(100% - 15%));
          }
          :hover > .simple-tooltip.bottom-left {
              transform: translate(-80%, 100%);
          }
        </style>
        <div id="scaleup-settings-entries" class="collapsible-content" style="display: block;margin-top:15px;">
        <div><ul style="padding-left:0px">
          <li><b class="settings-subheader">ScaleUp Settings</b></li>
          <li class="pl-5">
          <label for="scaleup_pixel_chunks">Resolution chunks: </label>
          <select id="scaleup_pixel_chunks" name="scaleup_pixel_chunks" onchange="setScaleUpSettings()">
            <option value="normal">Normal (exact)</option>
            <option value="16">16 pixel chunks</option>
            <option value="64">64 pixel chunks</option>
          </select>
          <label><small>(16px for ED v4; 64px for Latent Upscaler 2X compatibility, less accuracy)</small></label>
          </li>
          <li class="pl-5"><div class="input-toggle">
          <input id="scaleup_change_model" name="scaleup_change_model" type="checkbox" value="`+ScaleUpSettings.useChangedModel+`"  onchange="setScaleUpSettings()"> <label for="scaleup_change_model"></label>
          </div>
          <label for="scaleup_change_model">Use model selected above <small>(not the original model) Also changes guidance, sampler, and scheduler</small></label>
          </li>
          <li class="pl-5"><div class="input-toggle">
          <input id="scaleup_change_prompt" name="scaleup_change_prompt" type="checkbox" value="`+ScaleUpSettings.useChangedPrompt+`"  onchange="setScaleUpSettings()"> <label for="scaleup_change_prompt"></label>
          </div>
          <label for="scaleup_change_prompt">Use new prompt, above <small>(not the original prompt)</small></label>
          </li>
          <li class="pl-5"><div class="input-toggle">
          <input id="scaleup_split_size" name="scaleup_split_size" type="checkbox" value="`+ScaleUpSettings.useMaxSplitSize+`"  onchange="setScaleUpSettings()"> <label for="scaleup_split_size"></label>
          </div>
          <label for="scaleup_split_size">Use larger image size for all 4 split (tiled) images <small>(else, use current size x4)</small></label>
          </li>
          <li class="pl-5"><div class="input-toggle">
          <input id="scaleup_resize_sharpen" name="scaleup_resize_sharpen" type="checkbox" value="`+ScaleUpSettings.resizeImage+`"  onchange="setScaleUpSettings()"> <label for="scaleup_resize_sharpen"></label>
          </div>
          <label for="scaleup_resize_sharpen">Enhance Details <small>(Resize & sharpen image before ScaleUp)</small></label>
          </li>
          <li class="pl-5"><div class="input-toggle">
          <input id="scaleup_reuse_controlnet" name="scaleup_reuse_controlnet" type="checkbox" value="`+ScaleUpSettings.reuseControlnet+`"  onchange="setScaleUpSettings()"> <label for="scaleup_reuse_controlnet"></label>
          </div>
          <label for="scaleup_reuse_controlnet">Reuse controlnet <small>(if existing and if not using ScaleUp's controlnet)</small></label>
          </li>
          <li class="pl-5">
          <label for="scaleup_controlnet_type">ControlNet Type:</label>
          <select id="scaleup_controlnet_type" name="scaleup_controlnet_type" onchange="setScaleUpSettings()">
            <option value="tile"`+((ScaleUpSettings.controlnetType || "tile") === "tile" ? " selected" : "")+`>Tile</option>
            <option value="lineart_realistic"`+((ScaleUpSettings.controlnetType || "tile") === "lineart_realistic" ? " selected" : "")+`>Lineart (Realistic)</option>
            <option value="lineart_anime"`+((ScaleUpSettings.controlnetType || "tile") === "lineart_anime" ? " selected" : "")+`>Lineart (Anime)</option>
          </select>
          </li>
          <li class="pl-5"><div class="input-toggle">
          <input id="scaleup_use_input_steps" name="scaleup_use_input_steps" type="checkbox" value="`+ScaleUpSettings.useInputSteps+`" onchange="setScaleUpSettings()"> <label for="scaleup_use_input_steps">
          <!--<span class="simple-tooltip bottom-right">When enabled, uses the steps value from the input field above instead of that from the original image plus modifiers.</span>-->
          </label>
          </div>
          <label for="scaleup_use_input_steps">Use steps from above <small>(instead of computed increased steps)</small></label>
          <i class="fa-solid fa-circle-question help-btn"><span class="simple-tooltip bottom-right">When enabled, uses the steps value from the input field above instead of the steps from the original image plus modifiers.  Lower steps may reduce the detail quality.</span></i>
          </li>
        </ul></div>
        </div>`;
    outpaintSettings.innerHTML = tempHTML;
    var editorSettings = document.getElementById('editor-settings');
    editorSettings.parentNode.insertBefore(outpaintSettings, editorSettings.nextSibling);
    createCollapsibles(outpaintSettings);

    const icon = document.getElementById('reset-scaleup-settings');
    icon.addEventListener('click', scaleUpResetSettings);

    //Ensure switches match the settings (for the initial values), since "value=" in above HTML may not work.  But more importantly, we now load settings from storage.
    scaleUpResetSettings(null);
  }
  setup();

// Initialize Web Worker for Lanczos resampling using Blob
let lanczosWorker = null;
try {
  // Create worker from inline code (Blob)
  const workerCode = `
    // Lanczos kernel function
    function lanczosKernel(x, a) {
        if (x === 0) return 1;
        if (x < -a || x > a) return 0;
        const piX = Math.PI * x;
        return (a * Math.sin(piX) * Math.sin(piX / a)) / (piX * piX);
    }

    // Handle messages from main thread
    self.onmessage = function(event) {
        //console.log('[Worker] Received message type:', event.data.type);
        const { type, srcImageData, srcWidth, srcHeight, destWidth, destHeight, lobes } = event.data;

        if (type === 'resize') {
            try {
                //console.log('[Worker] Starting resize: ' + srcWidth + 'x' + srcHeight + ' -> ' + destWidth + 'x' + destHeight);
                
                const srcPixels = srcImageData.data;
                const destImageData = new ImageData(destWidth, destHeight);
                const destPixels = destImageData.data;

                const ratioX = srcWidth / destWidth;
                const ratioY = srcHeight / destHeight;
                const effectiveLobesX = ratioX < 1 ? Math.max(1, lobes / 2) : lobes;
                const effectiveLobesY = ratioY < 1 ? Math.max(1, lobes / 2) : lobes;
                const rangeX = Math.ceil(Math.max(ratioX, 1) * effectiveLobesX);
                const rangeY = Math.ceil(Math.max(ratioY, 1) * effectiveLobesY);

                let progressInterval = Math.max(1, Math.floor(destHeight / 5));
                let lastProgress = 0;

                for (let y = 0; y < destHeight; y++) {
                    if (y % progressInterval === 0 && y > lastProgress) {
                        lastProgress = y;
                        const prog = Math.round((y / destHeight) * 100);
                        self.postMessage({
                            type: 'progress',
                            progress: prog
                        });
                    }

                    for (let x = 0; x < destWidth; x++) {
                        let r = 0, g = 0, b = 0, a = 0, weightSum = 0;
                        const centerX = (x + 0.5) * ratioX;
                        const centerY = (y + 0.5) * ratioY;

                        for (let yy = Math.floor(centerY) - rangeY; yy <= Math.floor(centerY) + rangeY; yy++) {
                            for (let xx = Math.floor(centerX) - rangeX; xx <= Math.floor(centerX) + rangeX; xx++) {
                                if (xx >= 0 && xx < srcWidth && yy >= 0 && yy < srcHeight) {
                                    const dx = Math.abs(centerX - xx);
                                    const dy = Math.abs(centerY - yy);
                                    const weight = lanczosKernel(dx / Math.max(ratioX, 1), effectiveLobesX) * 
                                                   lanczosKernel(dy / Math.max(ratioY, 1), effectiveLobesY);

                                    const idx = (yy * srcWidth + xx) * 4;
                                    r += srcPixels[idx] * weight;
                                    g += srcPixels[idx + 1] * weight;
                                    b += srcPixels[idx + 2] * weight;
                                    a += srcPixels[idx + 3] * weight;
                                    weightSum += weight;
                                }
                            }
                        }

                        const destIdx = (y * destWidth + x) * 4;
                        destPixels[destIdx] = Math.round(r / weightSum);
                        destPixels[destIdx + 1] = Math.round(g / weightSum);
                        destPixels[destIdx + 2] = Math.round(b / weightSum);
                        destPixels[destIdx + 3] = Math.round(a / weightSum);
                    }
                }

                //console.log('[Worker] Resize complete, sending result');
                self.postMessage({
                    type: 'complete',
                    resultImageData: destImageData
                }, [destImageData.data.buffer]);
            } catch (error) {
                console.error('[Worker] Error during resize:', error.message);
                self.postMessage({
                    type: 'error',
                    error: error.message
                });
            }
        }
    };
  `;
  
  const blob = new Blob([workerCode], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(blob);
  lanczosWorker = new Worker(workerUrl);
  console.log('Lanczos Web Worker initialized from Blob');
} catch (error) {
  console.warn('Failed to initialize Lanczos Web Worker:', error);
  console.warn('Will fall back to main-thread Lanczos processing');
}

/**
 * Perform Lanczos resize using Web Worker
 * @param {HTMLCanvasElement|HTMLImageElement} sourceCanvas - Source image
 * @param {HTMLCanvasElement} resultCanvas - Destination canvas
 * @param {number} destWidth - Destination width
 * @param {number} destHeight - Destination height
 * @returns {Promise<ImageData>} Promise that resolves with resized ImageData
 */
function lanczosResizeAsync(sourceCanvas, resultCanvas, destWidth, destHeight) {
  return new Promise((resolve, reject) => {
    try {
      scaleupLog('[Main] lanczosResizeAsync called with target size: ' + destWidth + 'x' + destHeight);
      
      // Get source canvas context and data
      let srcCanvas = sourceCanvas;
      if (sourceCanvas instanceof HTMLImageElement) {
        scaleupLog('[Main] Converting HTMLImageElement to canvas');
        srcCanvas = document.createElement('canvas');
        srcCanvas.width = sourceCanvas.naturalWidth || sourceCanvas.width;
        srcCanvas.height = sourceCanvas.naturalHeight || sourceCanvas.height;
        const ctx = srcCanvas.getContext('2d');
        ctx.drawImage(sourceCanvas, 0, 0);
      }

      const srcCtx = srcCanvas.getContext('2d');
      const srcImageData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
      scaleupLog('[Main] Source image data extracted: ' + srcCanvas.width + 'x' + srcCanvas.height + ', buffer size: ' + srcImageData.data.length);

      if (lanczosWorker) {
        scaleupLog('[Main] Worker available, sending resize request');
        
        // Use worker for non-blocking processing
        const messageHandler = (event) => {
          try {
            scaleupLog('[Main] Received message from worker, type:', event.data.type);
            
            if (event.data.type === 'complete') {
              scaleupLog('[Main] Worker resize complete, applying result to canvas');
              lanczosWorker.removeEventListener('message', messageHandler);
              const resultImageData = event.data.resultImageData;
              scaleupLog('[Main] Result image data received: ' + resultImageData.width + 'x' + resultImageData.height);
              resolve(resultImageData);
            } else if (event.data.type === 'progress') {
              scaleupLog('[Main] Lanczos progress: ' + event.data.progress + '%');
            } else if (event.data.type === 'error') {
              console.error('[Main] Worker error:', event.data.error);
              lanczosWorker.removeEventListener('message', messageHandler);
              reject(new Error(event.data.error));
            }
          } catch (err) {
            console.error('[Main] Error in message handler:', err);
            lanczosWorker.removeEventListener('message', messageHandler);
            reject(err);
          }
        };

        lanczosWorker.addEventListener('message', messageHandler);
        lanczosWorker.addEventListener('error', (err) => {
          console.error('[Main] Worker error event:', err);
          lanczosWorker.removeEventListener('message', messageHandler);
          reject(err);
        });

        scaleupLog('[Main] Posting resize message to worker');
        
        // Send the resize request to the worker
        lanczosWorker.postMessage(
          {
            type: 'resize',
            srcImageData: srcImageData,
            srcWidth: srcCanvas.width,
            srcHeight: srcCanvas.height,
            destWidth: destWidth,
            destHeight: destHeight,
            lobes: 3
          },
          [srcImageData.data.buffer]  // Transfer buffer for performance
        );
        scaleupLog('[Main] Resize message sent to worker');
      } else {
        console.warn('[Main] Worker unavailable, using main thread (UI may freeze)');
        const resultImageData = lanczosResizeSync(srcCanvas, destWidth, destHeight);
        resolve(resultImageData);
      }
    } catch (error) {
      console.error('[Main] Error in lanczosResizeAsync:', error);
      reject(error);
    }
  });
}

/**
 * Synchronous Lanczos resize (fallback if worker unavailable)
 */
function lanczosResizeSync(srcCanvas, destWidth, destHeight) {
  const srcCtx = srcCanvas.getContext('2d');
  const srcImageData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const srcPixels = srcImageData.data;
  const destImageData = new ImageData(destWidth, destHeight);
  const destPixels = destImageData.data;

  const ratioX = srcCanvas.width / destWidth;
  const ratioY = srcCanvas.height / destHeight;
  const lobes = 3;
  const effectiveLobesX = ratioX < 1 ? Math.max(1, lobes / 2) : lobes;
  const effectiveLobesY = ratioY < 1 ? Math.max(1, lobes / 2) : lobes;
  const rangeX = Math.ceil(Math.max(ratioX, 1) * effectiveLobesX);
  const rangeY = Math.ceil(Math.max(ratioY, 1) * effectiveLobesY);

  for (let y = 0; y < destHeight; y++) {
    for (let x = 0; x < destWidth; x++) {
      let r = 0, g = 0, b = 0, a = 0, weightSum = 0;
      const centerX = (x + 0.5) * ratioX;
      const centerY = (y + 0.5) * ratioY;

      for (let yy = Math.floor(centerY) - rangeY; yy <= Math.floor(centerY) + rangeY; yy++) {
        for (let xx = Math.floor(centerX) - rangeX; xx <= Math.floor(centerX) + rangeX; xx++) {
          if (xx >= 0 && xx < srcCanvas.width && yy >= 0 && yy < srcCanvas.height) {
            const dx = Math.abs(centerX - xx);
            const dy = Math.abs(centerY - yy);
            const weight = lanczosKernel(dx / Math.max(ratioX, 1), effectiveLobesX) * 
                           lanczosKernel(dy / Math.max(ratioY, 1), effectiveLobesY);

            const idx = (yy * srcCanvas.width + xx) * 4;
            r += srcPixels[idx] * weight;
            g += srcPixels[idx + 1] * weight;
            b += srcPixels[idx + 2] * weight;
            a += srcPixels[idx + 3] * weight;
            weightSum += weight;
          }
        }
      }

      const destIdx = (y * destWidth + x) * 4;
      destPixels[destIdx] = r / weightSum;
      destPixels[destIdx + 1] = g / weightSum;
      destPixels[destIdx + 2] = b / weightSum;
      destPixels[destIdx + 3] = a / weightSum;
    }
  }

  return destImageData;
}

})();


function setScaleUpSettings() {
  ScaleUpSettings.pixelChunks = scaleup_pixel_chunks.value;
  ScaleUpSettings.useChangedPrompt = scaleup_change_prompt.checked;
  ScaleUpSettings.useChangedModel = scaleup_change_model.checked;
  ScaleUpSettings.useMaxSplitSize = scaleup_split_size.checked;
  ScaleUpSettings.resizeImage = scaleup_resize_sharpen.checked;
  ScaleUpSettings.reuseControlnet = scaleup_reuse_controlnet.checked;
  ScaleUpSettings.controlnetType = scaleup_controlnet_type.value;
  ScaleUpSettings.useInputSteps = scaleup_use_input_steps.checked;

  localStorage.setItem('ScaleUp_Plugin_Settings', JSON.stringify(ScaleUpSettings));  //Store settings
}

//Sets the default values for the settings.
//If reset=pointerevent, then we came from the reset click -- reset to absolute defaults
//if reset=null, just reload from saved settings
//Could manually remove/reset settings using:  localStorage.removeItem('ScaleUp_Plugin_Settings')
function scaleUpResetSettings(reset) {

  let settings = JSON.parse(localStorage.getItem('ScaleUp_Plugin_Settings'));
  if (settings == null || reset !=null) {  //if settings not found, just set everything
    ScaleUpSettings.pixelChunks = "normal";
    ScaleUpSettings.useChangedPrompt = false;
    ScaleUpSettings.useChangedModel = false;
    ScaleUpSettings.useMaxSplitSize = false;
    ScaleUpSettings.resizeImage = true;
    ScaleUpSettings.reuseControlnet = true;
    ScaleUpSettings.controlnetType = "tile";
    ScaleUpSettings.useInputSteps = false;

    //useControlNet = false;
  }
  else {  //if settings found, but we've added a new setting, use a default value instead.  (Not strictly necessary for this first group.)
    // Migrate from old use64PixelChunks to new pixelChunks
    if (settings.pixelChunks !== undefined) {
      ScaleUpSettings.pixelChunks = settings.pixelChunks ?? "normal";
    } else if (settings.use64PixelChunks !== undefined) {
      // Migration: old boolean -> new dropdown
      ScaleUpSettings.pixelChunks = settings.use64PixelChunks ? "64" : "normal";
      // Remove old use64PixelChunks setting (cleanup after migration)
      delete settings.use64PixelChunks;
    } else {
      ScaleUpSettings.pixelChunks = "normal";
    }
    ScaleUpSettings.useChangedPrompt =settings.useChangedPrompt ?? false;
    ScaleUpSettings.useChangedModel =settings.useChangedModel ?? false;
    ScaleUpSettings.useMaxSplitSize =settings.useMaxSplitSize ?? false;
    ScaleUpSettings.resizeImage =settings.resizeImage ?? true;
    ScaleUpSettings.reuseControlnet =settings.reuseControlnet ?? false;
    
    // Migrate from old animeControlnet setting to new controlnetType
    if (settings.controlnetType !== undefined) {
      ScaleUpSettings.controlnetType = settings.controlnetType ?? "tile";
    } else if (settings.animeControlnet !== undefined) {
      // Migration: old checkbox -> new dropdown
      ScaleUpSettings.controlnetType = settings.animeControlnet ? "lineart_anime" : "tile";

      // Remove old animeControlnet setting if it exists (cleanup after migration)
      delete settings.animeControlnet;
    } else {
      ScaleUpSettings.controlnetType = "tile";
    }
    
    ScaleUpSettings.useInputSteps =settings.useInputSteps ?? false;
    }
  

  localStorage.setItem('ScaleUp_Plugin_Settings', JSON.stringify(ScaleUpSettings));  //Store settings

  //set the input fields
  scaleup_pixel_chunks.value = ScaleUpSettings.pixelChunks || "normal";
  scaleup_change_prompt.checked = ScaleUpSettings.useChangedPrompt;
  scaleup_change_model.checked = ScaleUpSettings.useChangedModel;
  scaleup_split_size.checked = ScaleUpSettings.useMaxSplitSize;
  scaleup_resize_sharpen.checked = ScaleUpSettings.resizeImage;
  scaleup_reuse_controlnet.checked = ScaleUpSettings.reuseControlnet;
  scaleup_controlnet_type.value = ScaleUpSettings.controlnetType || "tile";
  scaleup_use_input_steps.checked = ScaleUpSettings.useInputSteps;
}

