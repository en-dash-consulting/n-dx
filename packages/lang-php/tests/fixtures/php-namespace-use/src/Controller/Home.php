<?php

namespace App\Controller;

use App;
use App\Entity;
use App\Entity\Gone;
use App\Model;
use App\Nowhere;
use App\Service;

class Home
{
    public function show(): void
    {
        new Entity\User();
        new Gone();
        new Model\Thing();
    }
}
