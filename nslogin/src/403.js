import {library, dom} from '@fortawesome/fontawesome-svg-core';
import {
    faHandPaper,
    faCircleXmark
} from '@fortawesome/free-solid-svg-icons';

library.add(faHand, faCircleXmark);


document.addEventListener('DOMContentLoaded', () => {
    dom.watch();
});
